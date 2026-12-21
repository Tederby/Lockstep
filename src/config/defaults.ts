import type { GameConfig } from '../engine/types.js';

export const DEFAULT_GAME_CONFIG: GameConfig = {
  themeId: 'lockstep_manor',
  evilCount: 1,
  night1NoKill: true,
  nightDurationSeconds: 60,
  dayReportDurationSeconds: 10,
  discussionVoteDurationSeconds: 180,
  selectiveTaskRatio: 0.5,
  includeAnalyst: true,
  includeMedic: true,
  minPlayers: 4,
  maxPlayers: 10
};

export function createDefaultConfig(overrides?: Partial<GameConfig>): GameConfig {
  return {
    ...DEFAULT_GAME_CONFIG,
    ...overrides
  };
}
