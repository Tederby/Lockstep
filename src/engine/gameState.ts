import type {
  CorpseDiscoveryEvent,
  CycleReport,
  Faction,
  GameConfig,
  GameResult,
  GameState,
  MapDefinition,
  MissingPlayerNotice,
  PlayerState,
  RoleId,
  StepIntent,
  StepSimulationResult,
  VoteResolution
} from './types.js';
import { createSeededRng } from './rng.js';
import { assignCycleTasks, evaluateAbandonedCycleTasks, type TaskTemplate } from './tasks.js';
import { simulateRoamingStep } from './simulation.js';

export interface StartGameOptions {
  normalTaskTemplates?: readonly TaskTemplate[];
  highRiskTaskTemplates?: readonly TaskTemplate[];
  seed?: number;
  roleOverrides?: Record<string, RoleId>;
}

export interface StepResolveOptions {
  unknownSilhouetteLabel?: string;
  nowIso?: string;
}

export function createInitialGameState(
  config: GameConfig,
  _map: MapDefinition,
  initialSeed?: number
): GameState {
  const seed = initialSeed ?? config.seed ?? 0x51a7c3e9;
  return {
    phase: 'LOBBY',
    cycle: 0,
    step: 0,
    config: { ...config },
    hostId: null,
    hostTransferVotes: {},
    readyToRoamIds: [],
    players: {},
    playerOrder: [],
    corpses: [],
    cycleDiscoveredCorpses: [],
    cycleKillUsed: false,
    devilStalkBlockedNextStep: false,
    incineratorUsedThisCycle: false,
    devilStepHistory: [],
    previousStepTraffic: {},
    previousStepSoloRooms: [],
    activeBlackoutNodeIds: [],
    cycleTasks: {},
    stepIntents: {},
    lastStepResult: null,
    lastCycleReport: null,
    votes: {},
    lastVoteByVoter: {},
    lastVoteResolution: null,
    tasksCompletedTotal: 0,
    result: null,
    seedState: seed >>> 0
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

/**
 * Returns true if any corpse discovery in the list belongs to a fresh victim from the current
 * cycle (previously alive at cycle start) and therefore triggers an immediate Forced Return.
 */
export function hasFreshCorpseDiscoveryTrigger(
  discoveries: readonly CorpseDiscoveryEvent[] | undefined
): boolean {
  return Boolean(discoveries?.some((d) => d.triggersEmergencyMeeting !== false));
}

/**
 * Determines whether a Discord user may view the omniscient Spectator / Arwah map.
 * Alive active players can never view it regardless of mode.
 */
export function canViewSpectatorMap(state: GameState, userId: string): boolean {
  const mode = state.config.spectatorMapMode;
  if (mode === 'off') return false;

  const player = state.players[userId];
  if (player && !player.spectator && player.alive) return false;

  if (mode === 'dead_only') {
    return Boolean(player && !player.spectator && !player.alive);
  }

  return true;
}

function resolveValidHostId(
  playerOrder: readonly string[],
  players: Record<string, PlayerState>,
  preferredHostId: string | null
): string | null {
  const hasHumanActive = playerOrder.some((id) => {
    const p = players[id];
    return p !== undefined && !p.spectator && !p.isBotAi;
  });

  if (preferredHostId) {
    const preferred = players[preferredHostId];
    if (preferred && !preferred.spectator && (!preferred.isBotAi || !hasHumanActive)) {
      return preferredHostId;
    }
  }

  const nextHuman = playerOrder.find((id) => {
    const p = players[id];
    return p !== undefined && !p.spectator && !p.isBotAi;
  });
  if (nextHuman) return nextHuman;

  const nextActive = playerOrder.find((id) => players[id] && !players[id]!.spectator);
  return nextActive ?? null;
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
  forceSpectator = false,
  isBotAi = false
): GameState {
  const existing = state.players[playerId];
  if (existing) {
    return {
      ...state,
      players: {
        ...state.players,
        [playerId]: { ...existing, displayName }
      }
    };
  }

  const isSpectator = state.phase !== 'LOBBY' || forceSpectator;
  const newPlayer: PlayerState = {
    id: playerId,
    displayName,
    alive: !isSpectator,
    spectator: isSpectator,
    ...(isBotAi ? { isBotAi: true } : {}),
    role: null,
    faction: null,
    currentRoom: hubNodeId,
    deathCycle: null,
    deathStep: null,
    deathCause: null
  };

  const nextPlayers = { ...state.players, [playerId]: newPlayer };
  const nextOrder = [...state.playerOrder, playerId];
  const nextHostId = resolveValidHostId(nextOrder, nextPlayers, state.hostId);

  return {
    ...state,
    players: nextPlayers,
    playerOrder: nextOrder,
    hostId: nextHostId
  };
}

export function unregisterPlayerInLobby(state: GameState, playerId: string): GameState {
  if (state.phase !== 'LOBBY' || !state.players[playerId]) {
    return state;
  }
  const nextPlayers = { ...state.players };
  delete nextPlayers[playerId];
  const nextOrder = state.playerOrder.filter((id) => id !== playerId);
  const nextVotes = { ...state.hostTransferVotes };
  delete nextVotes[playerId];
  const nextHostId = resolveValidHostId(
    nextOrder,
    nextPlayers,
    state.hostId === playerId ? null : state.hostId
  );

  return {
    ...state,
    players: nextPlayers,
    playerOrder: nextOrder,
    hostId: nextHostId,
    hostTransferVotes: nextHostId !== state.hostId ? {} : nextVotes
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
  const nextPlayers: Record<string, PlayerState> = {
    ...state.players,
    [playerId]: {
      ...existing,
      spectator: nextSpectator,
      alive: !nextSpectator
    }
  };
  const nextHostId = resolveValidHostId(
    state.playerOrder,
    nextPlayers,
    nextSpectator && state.hostId === playerId ? null : state.hostId
  );

  return {
    ...state,
    players: nextPlayers,
    hostId: nextHostId,
    hostTransferVotes: nextHostId !== state.hostId ? {} : state.hostTransferVotes
  };
}

/**
 * Allows active lobby players to vote to transfer Host if the current Host is AFK.
 * A strict majority (`> floor(active / 2)`) transfers host immediately.
 */
export function voteTransferHost(
  state: GameState,
  voterId: string,
  candidateId?: string
): { state: GameState; transferred: boolean; newHostId: string | null; votes: number; required: number } {
  if (state.phase !== 'LOBBY') {
    return { state, transferred: false, newHostId: state.hostId, votes: 0, required: 0 };
  }
  const active = getActivePlayers(state);
  const voter = state.players[voterId];
  if (!voter || voter.spectator || active.length < 2) {
    return { state, transferred: false, newHostId: state.hostId, votes: 0, required: 0 };
  }

  const eligibleCandidates = active.filter((p) => p.id !== state.hostId);
  const chosenCandidate =
    candidateId && eligibleCandidates.some((p) => p.id === candidateId)
      ? candidateId
      : eligibleCandidates[0]?.id;
  if (!chosenCandidate) {
    return { state, transferred: false, newHostId: state.hostId, votes: 0, required: 0 };
  }

  const nextVotes = {
    ...state.hostTransferVotes,
    [voterId]: chosenCandidate
  };
  const required = Math.floor(active.length / 2) + 1;
  const voteCountForCandidate = Object.values(nextVotes).filter((v) => v === chosenCandidate).length;

  if (voteCountForCandidate >= required) {
    return {
      state: {
        ...state,
        hostId: chosenCandidate,
        hostTransferVotes: {}
      },
      transferred: true,
      newHostId: chosenCandidate,
      votes: voteCountForCandidate,
      required
    };
  }

  return {
    state: {
      ...state,
      hostTransferVotes: nextVotes
    },
    transferred: false,
    newHostId: state.hostId,
    votes: voteCountForCandidate,
    required
  };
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

  if (!winnerFaction || !reason) return null;

  return {
    winnerFaction,
    reason,
    cyclesPlayed: state.cycle,
    players: active.map((p) => ({
      id: p.id,
      displayName: p.displayName,
      role: p.role ?? 'civilian',
      faction: p.faction ?? 'GOOD',
      alive: p.alive,
      deathCycle: p.deathCycle,
      deathStep: p.deathStep,
      deathCause: p.deathCause
    })),
    taskProgress: {
      completedTotal: state.tasksCompletedTotal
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
      `Minimal ${state.config.minPlayers} pemain aktif untuk mulai (saat ini ${active.length}).`
    );
  }
  if (active.length > state.config.maxPlayers) {
    throw new Error(
      `Maksimal ${state.config.maxPlayers} pemain aktif (saat ini ${active.length}).`
    );
  }

  const maxAllowedEvil = Math.max(1, Math.floor((active.length - 1) / 2));
  const rng = createSeededRng(options.seed ?? state.seedState);
  const roleByPlayerId = new Map<string, RoleId>();

  if (options.roleOverrides) {
    const forcedDevilIds: string[] = [];
    for (const p of active) {
      if (options.roleOverrides[p.id] === 'devil' && forcedDevilIds.length < maxAllowedEvil) {
        forcedDevilIds.push(p.id);
      }
    }
    const forcedDevilSet = new Set(forcedDevilIds);

    const maxForcedCivilian = active.length - Math.max(1, forcedDevilIds.length);
    const forcedCivilianIds: string[] = [];
    for (const p of active) {
      if (
        !forcedDevilSet.has(p.id) &&
        options.roleOverrides[p.id] === 'civilian' &&
        forcedCivilianIds.length < maxForcedCivilian
      ) {
        forcedCivilianIds.push(p.id);
      }
    }

    for (const id of forcedDevilIds) roleByPlayerId.set(id, 'devil');
    for (const id of forcedCivilianIds) roleByPlayerId.set(id, 'civilian');

    const effectiveEvilCount = Math.max(
      1,
      Math.min(Math.max(state.config.evilCount, forcedDevilIds.length), maxAllowedEvil)
    );
    const unassigned = active.filter((p) => !roleByPlayerId.has(p.id));
    const remainingEvil = Math.max(0, Math.min(effectiveEvilCount - forcedDevilIds.length, unassigned.length));
    const remainingDeck: RoleId[] = [];
    for (let i = 0; i < remainingEvil; i++) remainingDeck.push('devil');
    for (let i = remainingEvil; i < unassigned.length; i++) remainingDeck.push('civilian');
    const shuffledRemaining = rng.shuffle(remainingDeck);
    unassigned.forEach((p, idx) => {
      roleByPlayerId.set(p.id, shuffledRemaining[idx]!);
    });
  } else {
    const evilCount = Math.max(1, Math.min(state.config.evilCount, maxAllowedEvil));
    const goodCount = active.length - evilCount;

    const deck: RoleId[] = [];
    for (let i = 0; i < evilCount; i++) deck.push('devil');
    for (let i = 0; i < goodCount; i++) deck.push('civilian');

    const shuffled = rng.shuffle(deck);
    active.forEach((p, idx) => {
      roleByPlayerId.set(p.id, shuffled[idx]!);
    });
  }

  const nextPlayers: Record<string, PlayerState> = { ...state.players };
  active.forEach((p) => {
    const role = roleByPlayerId.get(p.id)!;
    const faction: Faction = role === 'devil' ? 'EVIL' : 'GOOD';
    nextPlayers[p.id] = {
      ...p,
      alive: true,
      role,
      faction,
      currentRoom: map.hubNodeId,
      deathCycle: null,
      deathStep: null,
      deathCause: null
    };
  });

  const assignedRoster = state.playerOrder
    .map((id) => nextPlayers[id]!)
    .filter((p) => !p.spectator);

  const cycleTasks = assignCycleTasks(
    assignedRoster,
    map,
    state.config,
    rng,
    options.normalTaskTemplates,
    options.highRiskTaskTemplates
  );

  return {
    ...state,
    phase: 'BRIEFING_MEETING',
    cycle: 1,
    step: 0,
    hostTransferVotes: {},
    readyToRoamIds: [],
    players: nextPlayers,
    corpses: [],
    cycleDiscoveredCorpses: [],
    cycleKillUsed: false,
    devilStalkBlockedNextStep: false,
    incineratorUsedThisCycle: false,
    devilStepHistory: [],
    previousStepTraffic: {},
    previousStepSoloRooms: [],
    activeBlackoutNodeIds: [],
    cycleTasks,
    stepIntents: {},
    lastStepResult: null,
    lastCycleReport: null,
    votes: {},
    lastVoteByVoter: {},
    lastVoteResolution: null,
    tasksCompletedTotal: 0,
    result: null,
    seedState: rng.getState()
  };
}

export function toggleReadyToRoam(state: GameState, playerId: string): GameState {
  if (state.phase !== 'BRIEFING_MEETING') return state;
  const p = state.players[playerId];
  if (!p || !p.alive || p.spectator) return state;

  const set = new Set(state.readyToRoamIds);
  if (set.has(playerId)) set.delete(playerId);
  else set.add(playerId);

  return {
    ...state,
    readyToRoamIds: [...set]
  };
}

export function haveAllAliveReadyToRoam(state: GameState): boolean {
  const alive = getAlivePlayers(state);
  return alive.length > 0 && alive.every((p) => state.readyToRoamIds.includes(p.id));
}

export function startRoamingFromBriefing(state: GameState): GameState {
  if (state.phase !== 'BRIEFING_MEETING') {
    throw new Error(`Cannot start roaming from phase ${state.phase}`);
  }
  return {
    ...state,
    phase: 'ROAMING_STEP',
    step: 1,
    readyToRoamIds: [],
    stepIntents: {}
  };
}

/**
 * Returns alive Good players currently sharing the Devil's room who can be killed at Tick 0.
 * Returns empty array if quota is spent, in Klinik (`f1_infirmary`), or in Step 1 hub gathering.
 */
export function getKillableGoodTargetsInRoom(
  state: GameState,
  map: MapDefinition,
  devilId: string,
  forForcedReturn = false
): PlayerState[] {
  if (state.cycleKillUsed) return [];
  const devil = state.players[devilId];
  if (!devil || !devil.alive || devil.spectator || devil.faction !== 'EVIL') return [];
  const room = devil.currentRoom;
  if (room === 'f1_infirmary') return [];
  if (!forForcedReturn && state.step === 1 && room === map.hubNodeId) return [];

  return state.playerOrder
    .map((id) => state.players[id]!)
    .filter(
      (p) =>
        p !== undefined &&
        p.alive &&
        !p.spectator &&
        p.faction === 'GOOD' &&
        p.currentRoom === room
    );
}

export function submitStepIntent(
  state: GameState,
  intent: StepIntent,
  map: MapDefinition
): GameState {
  if (state.phase !== 'ROAMING_STEP') {
    throw new Error(`Cannot submit step intent during phase ${state.phase}`);
  }
  const player = state.players[intent.playerId];
  if (!player || !player.alive || player.spectator) {
    throw new Error(`Player ${intent.playerId} is not an active alive player`);
  }
  if (intent.destinationRoomId !== 'STAY' && !map.nodes.some((n) => n.id === intent.destinationRoomId)) {
    throw new Error(`Invalid destinationRoomId: ${intent.destinationRoomId}`);
  }

  const sanitized: StepIntent = {
    playerId: intent.playerId,
    destinationRoomId: intent.destinationRoomId,
    gimmickTargetPlayerId: intent.gimmickTargetPlayerId,
    gimmickTargetRoomId: intent.gimmickTargetRoomId
  };

  if (player.faction === 'EVIL') {
    sanitized.ignoreCorpse = Boolean(intent.ignoreCorpse);
    if (intent.killTargetId) {
      const killable = getKillableGoodTargetsInRoom(state, map, intent.playerId, false);
      if (killable.some((t) => t.id === intent.killTargetId)) {
        sanitized.killTargetId = intent.killTargetId;
      }
    }
    if (intent.stalkTargetId) {
      const target = state.players[intent.stalkTargetId];
      if (target && target.alive && !target.spectator && target.id !== intent.playerId) {
        sanitized.stalkTargetId = intent.stalkTargetId;
      }
    }
  }

  return {
    ...state,
    stepIntents: {
      ...state.stepIntents,
      [intent.playerId]: sanitized
    }
  };
}

/**
 * Allows a Devil to arm or clear a Tick-0 pre-return kill during the final-step `ROAMING_PAUSE`
 * (right before forced return to `f1_courtroom`).
 */
export function submitPreReturnKillIntent(
  state: GameState,
  devilId: string,
  targetId: string | undefined,
  map: MapDefinition
): GameState {
  if (state.phase !== 'ROAMING_PAUSE') {
    return state;
  }
  const devil = state.players[devilId];
  if (!devil || !devil.alive || devil.spectator || devil.faction !== 'EVIL') {
    return state;
  }
  const nextIntents = { ...state.stepIntents };
  if (!targetId) {
    delete nextIntents[devilId];
    return { ...state, stepIntents: nextIntents };
  }
  const killable = getKillableGoodTargetsInRoom(state, map, devilId, true);
  if (!killable.some((t) => t.id === targetId)) {
    return state;
  }
  nextIntents[devilId] = {
    playerId: devilId,
    destinationRoomId: map.hubNodeId,
    killTargetId: targetId
  };
  return { ...state, stepIntents: nextIntents };
}

export function haveAllAliveSubmittedStepIntents(state: GameState): boolean {
  const alive = getAlivePlayers(state);
  return alive.length > 0 && alive.every((p) => state.stepIntents[p.id] !== undefined);
}

export function resolveCurrentRoamingStep(
  state: GameState,
  map: MapDefinition,
  options: StepResolveOptions = {}
): { state: GameState; stepResult: StepSimulationResult } {
  if (state.phase !== 'ROAMING_STEP') {
    throw new Error(`Cannot resolve roaming step during phase ${state.phase}`);
  }

  const rng = createSeededRng(state.seedState);
  const stepResult = simulateRoamingStep({
    cycle: state.cycle,
    step: state.step,
    isForcedReturn: false,
    map,
    players: state.players,
    playerOrder: state.playerOrder,
    intents: state.stepIntents,
    cycleTasks: state.cycleTasks,
    corpses: state.corpses,
    cycleKillUsed: state.cycleKillUsed,
    devilStalkBlockedNextStep: state.devilStalkBlockedNextStep,
    incineratorUsedThisCycle: state.incineratorUsedThisCycle,
    devilStepHistory: state.devilStepHistory,
    lastVoteByVoter: state.lastVoteByVoter,
    previousStepTraffic: state.previousStepTraffic,
    previousStepSoloRooms: state.previousStepSoloRooms,
    activeBlackoutNodeIds: state.activeBlackoutNodeIds,
    rng,
    unknownSilhouetteLabel: options.unknownSilhouetteLabel
  });

  const nextPlayers: Record<string, PlayerState> = { ...state.players };
  const killByVictim = new Map(stepResult.kills.map((k) => [k.victimId, k]));

  for (const pid of state.playerOrder) {
    const p = nextPlayers[pid]!;
    if (!p.alive || p.spectator) continue;
    const kill = killByVictim.get(pid);
    const path = stepResult.pathsByPlayer[pid];
    if (kill) {
      nextPlayers[pid] = {
        ...p,
        alive: false,
        currentRoom: kill.roomId,
        deathCycle: state.cycle,
        deathStep: state.step,
        deathCause: 'devil_kill'
      };
    } else if (path) {
      nextPlayers[pid] = {
        ...p,
        currentRoom: path.endRoomId
      };
    }
  }

  const nextDevilHistory = [...state.devilStepHistory];
  for (const pid of state.playerOrder) {
    const p = nextPlayers[pid]!;
    if (p.alive && p.faction === 'EVIL') {
      nextDevilHistory.push({
        cycle: state.cycle,
        step: state.step,
        roomId: p.currentRoom,
        devilId: pid
      });
    }
  }

  // Update cycleTasks completion state from stepResult
  const nextCycleTasks = { ...state.cycleTasks };
  for (const comp of stepResult.taskCompletions) {
    const existing = nextCycleTasks[comp.playerId];
    if (existing) {
      nextCycleTasks[comp.playerId] = {
        ...existing,
        completed: true,
        completedStep: state.step,
        rewardClue: comp.rewardClue
      };
    }
  }

  const existingDiscoveryIds = new Set(state.cycleDiscoveredCorpses.map((d) => d.corpseId));
  const nextCycleDiscoveries = [
    ...state.cycleDiscoveredCorpses,
    ...stepResult.corpseDiscoveries.filter((d) => !existingDiscoveryIds.has(d.corpseId))
  ];

  let nextState: GameState = {
    ...state,
    phase: 'ROAMING_PAUSE',
    players: nextPlayers,
    corpses: stepResult.nextCorpses,
    cycleDiscoveredCorpses: nextCycleDiscoveries,
    cycleKillUsed: state.cycleKillUsed || stepResult.kills.length > 0,
    devilStalkBlockedNextStep: stepResult.devilStalkBlockedNextStep,
    incineratorUsedThisCycle: stepResult.incineratorUsed,
    devilStepHistory: nextDevilHistory,
    previousStepTraffic: stepResult.trafficByRoom,
    previousStepSoloRooms: stepResult.soloGoodRoomsEnd,
    activeBlackoutNodeIds: stepResult.blackoutNodeIdsAfter,
    cycleTasks: nextCycleTasks,
    stepIntents: {},
    lastStepResult: stepResult,
    tasksCompletedTotal: state.tasksCompletedTotal + stepResult.taskCompletions.length,
    seedState: rng.getState()
  };

  const win = checkWinCondition(nextState, options.nowIso);
  if (win) {
    nextState = {
      ...nextState,
      phase: 'GAME_OVER',
      result: win
    };
  }

  return { state: nextState, stepResult };
}

/**
 * Advances out of `ROAMING_PAUSE`:
 * - If a corpse was discovered this step OR `step >= roamingStepsPerCycle`, runs forced return
 *   to `f1_courtroom` (still generating 3-tier clues!) and enters `DAY_REPORT`.
 * - Otherwise advances directly to `step + 1` in `ROAMING_STEP`.
 */
export function advanceFromRoamingPause(
  state: GameState,
  map: MapDefinition,
  options: StepResolveOptions = {}
): { state: GameState; enteredMeeting: boolean; cycleReport?: CycleReport } {
  if (state.phase !== 'ROAMING_PAUSE') {
    throw new Error(`Cannot advance from pause during phase ${state.phase}`);
  }

  const discoveredThisStep = state.lastStepResult?.corpseDiscoveries ?? [];
  const triggeredByFreshCorpse = hasFreshCorpseDiscoveryTrigger(discoveredThisStep);
  const shouldReturnToMeeting =
    triggeredByFreshCorpse || state.step >= state.config.roamingStepsPerCycle;

  if (!shouldReturnToMeeting) {
    return {
      state: {
        ...state,
        phase: 'ROAMING_STEP',
        step: state.step + 1,
        stepIntents: {}
      },
      enteredMeeting: false
    };
  }

  const rng = createSeededRng(state.seedState);
  const abandoned = evaluateAbandonedCycleTasks({
    tasks: state.cycleTasks,
    players: state.players,
    playerOrder: state.playerOrder,
    map,
    rng
  });

  // All undiscovered corpses produce Opsi A2 Missing Player floor-only notices
  const missingNotices: MissingPlayerNotice[] = state.corpses
    .filter((c) => !c.discovered)
    .map((c) => ({
      corpseId: c.id,
      victimId: c.victimId,
      victimName: c.victimName,
      lastFloor: c.floor
    }));

  const forcedReturnResult = simulateRoamingStep({
    cycle: state.cycle,
    step: state.step,
    isForcedReturn: true,
    map,
    players: state.players,
    playerOrder: state.playerOrder,
    intents: state.stepIntents,
    cycleTasks: state.cycleTasks,
    corpses: state.corpses,
    cycleKillUsed: state.cycleKillUsed,
    devilStalkBlockedNextStep: false,
    incineratorUsedThisCycle: state.incineratorUsedThisCycle,
    devilStepHistory: state.devilStepHistory,
    lastVoteByVoter: state.lastVoteByVoter,
    previousStepTraffic: state.previousStepTraffic,
    previousStepSoloRooms: state.previousStepSoloRooms,
    activeBlackoutNodeIds: state.activeBlackoutNodeIds,
    abandonedAnomalies: abandoned.anomalies,
    missingNotices: [],
    rng,
    unknownSilhouetteLabel: options.unknownSilhouetteLabel
  });

  // Apply pre-return kills & return survivors to `f1_courtroom`
  const nextPlayers: Record<string, PlayerState> = { ...state.players };
  const killByVictim = new Map(forcedReturnResult.kills.map((k) => [k.victimId, k]));
  for (const pid of state.playerOrder) {
    const p = nextPlayers[pid]!;
    if (!p.alive || p.spectator) continue;
    const kill = killByVictim.get(pid);
    if (kill) {
      nextPlayers[pid] = {
        ...p,
        alive: false,
        currentRoom: kill.roomId,
        deathCycle: state.cycle,
        deathStep: state.step,
        deathCause: 'devil_kill'
      };
    } else {
      nextPlayers[pid] = { ...p, currentRoom: map.hubNodeId };
    }
  }

  const finalCorpses = forcedReturnResult.nextCorpses;
  const seenDiscoveryIds = new Set<string>();
  const combinedDiscoveries: CorpseDiscoveryEvent[] = [];
  for (const d of [
    ...state.cycleDiscoveredCorpses,
    ...discoveredThisStep,
    ...forcedReturnResult.corpseDiscoveries
  ]) {
    if (seenDiscoveryIds.has(d.corpseId)) continue;
    seenDiscoveryIds.add(d.corpseId);
    combinedDiscoveries.push(d);
  }
  const finalMissingNotices: MissingPlayerNotice[] = finalCorpses
    .filter((c) => !c.discovered)
    .map((c) => ({
      corpseId: c.id,
      victimId: c.victimId,
      victimName: c.victimName,
      lastFloor: c.floor
    }));

  const tasksCompletedThisCycle = Object.values(state.cycleTasks).filter((t) => t.completed).length;
  const mergedBlackout = [
    ...new Set([...state.activeBlackoutNodeIds, ...abandoned.nextBlackoutNodeIds])
  ].sort();

  const cycleReport: CycleReport = {
    cycle: state.cycle,
    trigger: triggeredByFreshCorpse ? 'corpse_discovered' : 'steps_completed',
    corpseDiscoveries: combinedDiscoveries,
    missingNotices: finalMissingNotices,
    abandonedAnomalies: abandoned.anomalies,
    tasksCompletedThisCycle,
    forcedReturnResult
  };

  let nextState: GameState = {
    ...state,
    phase: 'DAY_REPORT',
    players: nextPlayers,
    corpses: finalCorpses,
    cycleKillUsed: state.cycleKillUsed || forcedReturnResult.kills.length > 0,
    activeBlackoutNodeIds: mergedBlackout,
    lastStepResult: forcedReturnResult,
    lastCycleReport: cycleReport,
    stepIntents: {},
    votes: {},
    lastVoteResolution: null,
    seedState: rng.getState()
  };

  const win = checkWinCondition(nextState, options.nowIso);
  if (win) {
    nextState = {
      ...nextState,
      phase: 'GAME_OVER',
      result: win
    };
  }

  return { state: nextState, enteredMeeting: true, cycleReport };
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
  const countForTarget = Object.values(nextVotes).filter((v) => v === targetIdOrSkip).length;

  return {
    state: {
      ...state,
      votes: nextVotes
    },
    majorityReached: countForTarget >= majorityThreshold
  };
}

/**
 * Resolves anonymous voting and pauses on `VOTE_RESULT` (never jumps directly to roaming!).
 * Keeps private `lastVoteByVoter` ONLY for the `f1_courtroom` Kotak Suara gimmick.
 */
export function resolveDayVote(
  state: GameState,
  options: { nowIso?: string } = {}
): { state: GameState; resolution: VoteResolution } {
  if (state.phase !== 'DISCUSSION_VOTE') {
    throw new Error(`Cannot resolve vote from phase ${state.phase}`);
  }

  const alive = getAlivePlayers(state);
  const majorityThreshold = Math.floor(alive.length / 2) + 1;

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
      deathCycle: state.cycle,
      deathStep: null,
      deathCause: 'day_vote'
    };
  }

  let nextState: GameState = {
    ...state,
    phase: 'VOTE_RESULT',
    players: nextPlayers,
    lastVoteByVoter: { ...state.votes },
    lastVoteResolution: resolution
  };

  const win = checkWinCondition(nextState, options.nowIso);
  if (win) {
    nextState = {
      ...nextState,
      phase: 'GAME_OVER',
      result: win
    };
  }

  return { state: nextState, resolution };
}

/**
 * Transitions from `VOTE_RESULT` into the next Roaming cycle:
 * - Newly discovered corpses from the meeting that just ended become active TKP revisits.
 * - Resets Devil cycle kill quota & Insinerator state.
 * - Assigns fresh Cycle Enabler Tasks.
 */
export function advanceFromVoteResult(
  state: GameState,
  map: MapDefinition,
  options: {
    normalTaskTemplates?: readonly TaskTemplate[];
    highRiskTaskTemplates?: readonly TaskTemplate[];
  } = {}
): GameState {
  if (state.phase !== 'VOTE_RESULT') {
    throw new Error(`Cannot advance from vote result during phase ${state.phase}`);
  }

  const rng = createSeededRng(state.seedState);
  const nextCorpses = state.corpses.map((c) =>
    c.discovered ? { ...c, tkpRevisitActive: true } : c
  );

  const nextTasks = assignCycleTasks(
    getAlivePlayers(state),
    map,
    state.config,
    rng,
    options.normalTaskTemplates,
    options.highRiskTaskTemplates
  );

  return {
    ...state,
    phase: 'ROAMING_STEP',
    cycle: state.cycle + 1,
    step: 1,
    corpses: nextCorpses,
    cycleDiscoveredCorpses: [],
    cycleKillUsed: false,
    devilStalkBlockedNextStep: false,
    incineratorUsedThisCycle: false,
    cycleTasks: nextTasks,
    stepIntents: {},
    votes: {},
    seedState: rng.getState()
  };
}
