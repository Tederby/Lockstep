import { ROOM_GIMMICKS } from '../config/gimmicks.js';
import type { SeededRng } from './rng.js';
import type { GameState, MapDefinition, StepIntent } from './types.js';

export const BOT_AI_NAMES = [
  'Bot Alya',
  'Bot Bima',
  'Bot Citra',
  'Bot Dito',
  'Bot Eka',
  'Bot Fajar',
  'Bot Gita',
  'Bot Hadi',
  'Bot Indra',
  'Bot Joko'
] as const;

export function createBotAiId(index: number): string {
  return `bot_ai_${index}`;
}

export function getBotBriefingReadyIds(state: GameState): string[] {
  return state.playerOrder.filter((id) => {
    const p = state.players[id];
    return p !== undefined && p.alive && !p.spectator && Boolean(p.isBotAi);
  });
}

/**
 * Generates pure, deterministic heuristic step intents for alive virtual Bot AI players
 * who have not yet submitted an intent for the current step.
 */
export function generateBotStepIntents(
  state: GameState,
  map: MapDefinition,
  rng: SeededRng
): Record<string, StepIntent> {
  const generated: Record<string, StepIntent> = {};
  const alive = state.playerOrder
    .map((id) => state.players[id]!)
    .filter((p) => p !== undefined && p.alive && !p.spectator);

  const selectableRoomIds = map.nodes
    .filter((n) => n.selectable !== false)
    .map((n) => n.id);
  const selectableSet = new Set(selectableRoomIds);
  const gimmickRoomIds = Object.keys(ROOM_GIMMICKS).filter((id) => selectableSet.has(id));
  const nonClinicRooms = selectableRoomIds.filter(
    (id) => id !== 'f1_infirmary' && id !== map.hubNodeId
  );

  const highRiskRooms = Object.values(state.cycleTasks)
    .filter((t) => !t.completed && t.risk === 'high' && state.players[t.playerId]?.alive)
    .map((t) => t.roomId)
    .filter((id) => selectableSet.has(id));

  const activeTkpRooms = state.corpses
    .filter((c) => c.discovered && c.tkpRevisitActive && !c.forensicWipedByDevil)
    .map((c) => c.roomId);

  const hasUndiscoveredFreshCorpse = state.corpses.some(
    (c) => !c.discovered && !c.incineratedTamper
  );

  const aliveGoodIds = alive.filter((p) => p.faction === 'GOOD').map((p) => p.id);
  const soloNonClinicRooms = state.previousStepSoloRooms.filter(
    (id) => id !== 'f1_infirmary' && selectableSet.has(id)
  );
  const breakerRooms = ['ext_warehouse', 'ext_sunroom'].filter((id) => selectableSet.has(id));

  for (const bot of alive) {
    if (!bot.isBotAi) continue;
    if (state.stepIntents[bot.id] !== undefined) continue;

    if (bot.faction === 'GOOD') {
      const task = state.cycleTasks[bot.id];
      let destinationRoomId = 'STAY';

      if (task && !task.completed && rng.next() < 0.7) {
        destinationRoomId = task.roomId === bot.currentRoom ? 'STAY' : task.roomId;
      } else if (rng.next() < 0.1) {
        destinationRoomId = 'STAY';
      } else if (gimmickRoomIds.length > 0 && rng.next() < 0.35) {
        destinationRoomId = rng.pick(gimmickRoomIds);
      } else if (selectableRoomIds.length > 0) {
        destinationRoomId = rng.pick(selectableRoomIds);
      }

      const resolvedRoom = destinationRoomId === 'STAY' ? bot.currentRoom : destinationRoomId;
      const intent: StepIntent = {
        playerId: bot.id,
        destinationRoomId
      };

      if (resolvedRoom === 'f1_courtroom') {
        const others = alive.filter((p) => p.id !== bot.id);
        if (others.length > 0) {
          intent.gimmickTargetPlayerId = rng.pick(others).id;
        }
      }

      generated[bot.id] = intent;
      continue;
    }

    // Devil bot heuristic
    const ignoreCorpse = rng.next() < 0.75;
    let intent: StepIntent = {
      playerId: bot.id,
      destinationRoomId:
        selectableRoomIds.length > 0 ? rng.pick(selectableRoomIds) : 'STAY',
      devilMode: 'none',
      ignoreCorpse
    };

    if (!state.cycleKillUsed) {
      if (state.step <= 1) {
        if (rng.next() < 0.5) {
          const pool = highRiskRooms.length > 0 ? highRiskRooms : nonClinicRooms;
          intent.devilMode = 'ambush';
          intent.destinationRoomId =
            pool.length > 0 ? rng.pick(pool) : intent.destinationRoomId;
        } else {
          intent.devilMode = 'none';
          intent.destinationRoomId =
            selectableRoomIds.length > 0 ? rng.pick(selectableRoomIds) : 'STAY';
        }
      } else if (
        !state.devilStalkBlockedNextStep &&
        aliveGoodIds.length > 0 &&
        rng.next() < 0.45
      ) {
        intent.devilMode = 'stalk';
        intent.devilTargetId = rng.pick(aliveGoodIds);
        intent.destinationRoomId =
          selectableRoomIds.length > 0 ? rng.pick(selectableRoomIds) : 'STAY';
      } else if (rng.next() < 0.65) {
        const pool =
          highRiskRooms.length > 0
            ? highRiskRooms
            : soloNonClinicRooms.length > 0
              ? soloNonClinicRooms
              : nonClinicRooms;
        intent.devilMode = 'ambush';
        intent.destinationRoomId =
          pool.length > 0 ? rng.pick(pool) : intent.destinationRoomId;
      } else if (
        hasUndiscoveredFreshCorpse &&
        !state.incineratorUsedThisCycle &&
        selectableSet.has('b1f_incinerator')
      ) {
        intent.devilMode = 'none';
        intent.destinationRoomId = 'b1f_incinerator';
      } else if (activeTkpRooms.length > 0) {
        intent.devilMode = 'none';
        intent.destinationRoomId = activeTkpRooms[0]!;
      }
    } else {
      intent.devilMode = 'none';
      if (
        hasUndiscoveredFreshCorpse &&
        !state.incineratorUsedThisCycle &&
        selectableSet.has('b1f_incinerator') &&
        rng.next() < 0.45
      ) {
        intent.destinationRoomId = 'b1f_incinerator';
      } else if (activeTkpRooms.length > 0 && rng.next() < 0.45) {
        intent.destinationRoomId = rng.pick(activeTkpRooms);
      } else if (breakerRooms.length > 0 && rng.next() < 0.25) {
        intent.destinationRoomId = rng.pick(breakerRooms);
        if (selectableRoomIds.length > 0) {
          intent.gimmickTargetRoomId = rng.pick(selectableRoomIds);
        }
      } else if (selectableRoomIds.length > 0) {
        intent.destinationRoomId = rng.pick(selectableRoomIds);
      }
    }

    if (
      breakerRooms.includes(intent.destinationRoomId) &&
      !intent.gimmickTargetRoomId &&
      selectableRoomIds.length > 0
    ) {
      intent.gimmickTargetRoomId = rng.pick(selectableRoomIds);
    }

    generated[bot.id] = intent;
  }

  return generated;
}

/**
 * Generates pure, deterministic heuristic meeting votes for alive virtual Bot AI players
 * who have not yet voted. Devil bots never vote for fellow Devil teammates.
 */
export function generateBotVotes(
  state: GameState,
  rng: SeededRng
): Record<string, string> {
  const generated: Record<string, string> = {};
  const alive = state.playerOrder
    .map((id) => state.players[id]!)
    .filter((p) => p !== undefined && p.alive && !p.spectator);

  const anomalyNames = new Set<string>();
  for (const anomaly of state.lastCycleReport?.abandonedAnomalies ?? []) {
    for (const name of anomaly.suspectNames) {
      anomalyNames.add(name);
    }
  }

  for (const bot of alive) {
    if (!bot.isBotAi) continue;
    if (state.votes[bot.id] !== undefined) continue;

    const eligibleTargets = alive.filter((p) => {
      if (p.id === bot.id) return false;
      if (bot.faction === 'EVIL' && p.faction === 'EVIL') return false;
      return true;
    });
    const eligibleIds = new Set(eligibleTargets.map((p) => p.id));

    const suspectSet = new Set<string>();
    const goodIntel = state.lastStepResult?.goodIntelByPlayer[bot.id];
    if (goodIntel) {
      for (const sighting of goodIntel.sightings) {
        if (
          sighting.clueTier === 'explicit' &&
          sighting.otherPlayerId &&
          eligibleIds.has(sighting.otherPlayerId)
        ) {
          suspectSet.add(sighting.otherPlayerId);
        }
      }
    }
    for (const target of eligibleTargets) {
      if (anomalyNames.has(target.displayName)) {
        suspectSet.add(target.id);
      }
    }

    const suspects = [...suspectSet];
    if (suspects.length > 0 && rng.next() < 0.6) {
      generated[bot.id] = rng.pick(suspects);
    } else if (eligibleTargets.length > 0 && rng.next() < 0.3) {
      generated[bot.id] = rng.pick(eligibleTargets).id;
    } else {
      generated[bot.id] = 'SKIP';
    }
  }

  return generated;
}
