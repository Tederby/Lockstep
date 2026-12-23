import type { GameConfig } from '../engine/types.js';

export const DEFAULT_GAME_CONFIG: GameConfig = {
  themeId: 'lockstep_manor',
  evilCount: 1,
  roamingStepsPerCycle: 3,
  roamingStepDurationSeconds: 25,
  roamingStepPauseSeconds: 4,
  returnPrepPauseSeconds: 10,
  briefingDurationSeconds: 300,
  dayReportDurationSeconds: 10,
  discussionVoteDurationSeconds: 180,
  voteResultDurationSeconds: 10,
  selectiveTaskRatio: 0.5,
  highRiskTaskCount: 2,
  spectatorMapMode: 'dead_only',
  voiceSfxEnabled: true,
  stepAdvisorEnabled: true,
  webCompanionEnabled: true,
  minPlayers: 4,
  maxPlayers: 10
};

export function createDefaultConfig(overrides?: Partial<GameConfig>): GameConfig {
  return {
    ...DEFAULT_GAME_CONFIG,
    ...overrides
  };
}
