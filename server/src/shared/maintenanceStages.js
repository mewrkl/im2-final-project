// Transition rules for a maintenance log's stage (ADR-0024).
//
// The stage LIST lives in shared/enums.js like every other enum (ADR-0004).
// This module owns only the RULES for moving between stages, and it READS
// that list rather than restating it — so lengthening the pipeline needs no
// edit here, and the two can never drift.
//
// The rules:
//   * forward only, and skipping ahead is legal. A Cleaning job has no
//     diagnose or parts phase, and 'Scheduled' -> 'Completed' in one move
//     has been allowed since the feature shipped.
//   * never backwards, and never out of a terminal stage.
//   * 'Cancelled' sits OFF the pipeline: reachable from any open stage,
//     terminal once reached.
//
// 'Cancelled' is the one enum literal this file names. It is a business rule
// ("the abort stage"), not an option source — the same latitude StatusBadge
// and chartColors take with their display maps.

import ENUMS from './enums.js';

export const CANCELLED = 'Cancelled';

/** The pipeline in running order, first stage to last. Excludes 'Cancelled'. */
export const PIPELINE = ENUMS.maintenanceStage;

/**
 * The last pipeline stage — reaching it ends the run normally. Derived from
 * the list's own order rather than named, so it follows the pipeline.
 */
export const FINAL_STAGE = PIPELINE[PIPELINE.length - 1];

/** Position in the pipeline (0-based), or -1 for 'Cancelled' and unknowns. */
export function stageIndex(stage) {
  return PIPELINE.indexOf(stage);
}

/** True for a real pipeline stage that still accepts work — neither terminal. */
export function isOpen(stage) {
  return stageIndex(stage) !== -1 && stage !== FINAL_STAGE;
}

/** True when `to` sits strictly later on the pipeline than `from`. */
export function isForward(from, to) {
  const fromIndex = stageIndex(from);
  const toIndex = stageIndex(to);
  return fromIndex !== -1 && toIndex !== -1 && toIndex > fromIndex;
}

/**
 * Whether `from -> to` is a legal move.
 *
 * Cancelling is legal from any open stage. Everything else must advance along
 * the pipeline, which rules out backward moves, no-op moves, moves out of
 * either terminal stage, and anything involving a value that is not a stage.
 */
export function canTransition(from, to) {
  if (to === CANCELLED) {
    return isOpen(from);
  }
  return isForward(from, to);
}

/** The stages reachable from `stage` right now, in pipeline order. */
export function nextStages(stage) {
  if (!isOpen(stage)) {
    return [];
  }
  return [...PIPELINE.slice(stageIndex(stage) + 1), CANCELLED];
}

export default {
  CANCELLED,
  PIPELINE,
  FINAL_STAGE,
  stageIndex,
  isOpen,
  isForward,
  canTransition,
  nextStages,
};
