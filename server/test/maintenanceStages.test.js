import { describe, it, expect } from 'vitest';
import ENUMS from '../src/shared/enums.js';
import {
  CANCELLED,
  PIPELINE,
  FINAL_STAGE,
  stageIndex,
  isOpen,
  isForward,
  canTransition,
  nextStages,
} from '../src/shared/maintenanceStages.js';

// Pure unit tests, no DB round trip — maintenance.test.js drives the same
// rules through real PATCHes and asserts the HTTP status they produce. These
// isolate the rule table itself, so a transition regression is caught here
// with a one-line failure instead of as a 409 several layers up.
//
// Deliberately written against the pipeline as DATA (PIPELINE[0], the last
// entry, neighbours) rather than against stage names. The pipeline gains four
// stages in the schema slice, and these assertions must survive that without
// edits — if a test here needs rewriting when a stage is added, the rule it
// pins was really an assertion about one stage's name.

describe('PIPELINE', () => {
  it('is the maintenanceStatus list minus the off-pipeline abort stage', () => {
    expect(PIPELINE).toEqual(ENUMS.maintenanceStatus.filter((s) => s !== CANCELLED));
  });

  it('never contains Cancelled — a cancelled job left the pipeline', () => {
    expect(PIPELINE).not.toContain(CANCELLED);
  });

  it('FINAL_STAGE is the last entry, derived rather than named', () => {
    expect(FINAL_STAGE).toBe(PIPELINE[PIPELINE.length - 1]);
  });
});

describe('stageIndex', () => {
  it('places every pipeline stage at its running-order position', () => {
    PIPELINE.forEach((stage, index) => {
      expect(stageIndex(stage)).toBe(index);
    });
  });

  it('returns -1 for Cancelled and for a value that is not a stage', () => {
    expect(stageIndex(CANCELLED)).toBe(-1);
    expect(stageIndex('Sorting Socks')).toBe(-1);
    expect(stageIndex(undefined)).toBe(-1);
  });
});

describe('isOpen', () => {
  it('is true for every stage before the last', () => {
    PIPELINE.slice(0, -1).forEach((stage) => {
      expect(isOpen(stage)).toBe(true);
    });
  });

  it('is false for both terminal stages', () => {
    expect(isOpen(FINAL_STAGE)).toBe(false);
    expect(isOpen(CANCELLED)).toBe(false);
  });

  it('is false for a value that is not a stage', () => {
    expect(isOpen('Sorting Socks')).toBe(false);
  });
});

describe('isForward', () => {
  it('accepts each adjacent step along the pipeline', () => {
    for (let i = 0; i < PIPELINE.length - 1; i += 1) {
      expect(isForward(PIPELINE[i], PIPELINE[i + 1])).toBe(true);
    }
  });

  it('accepts a skip over intermediate stages — first straight to last', () => {
    // The behaviour that has always been legal: a job with no diagnose or
    // parts phase closes in one move.
    expect(isForward(PIPELINE[0], FINAL_STAGE)).toBe(true);
  });

  it('rejects every backward step', () => {
    for (let i = PIPELINE.length - 1; i > 0; i -= 1) {
      expect(isForward(PIPELINE[i], PIPELINE[i - 1])).toBe(false);
    }
  });

  it('rejects a stage moving to itself', () => {
    PIPELINE.forEach((stage) => {
      expect(isForward(stage, stage)).toBe(false);
    });
  });
});

describe('canTransition', () => {
  it('allows cancelling from any open stage', () => {
    PIPELINE.slice(0, -1).forEach((stage) => {
      expect(canTransition(stage, CANCELLED)).toBe(true);
    });
  });

  it('refuses to cancel a finished job', () => {
    expect(canTransition(FINAL_STAGE, CANCELLED)).toBe(false);
  });

  it('refuses to cancel an already-cancelled job', () => {
    expect(canTransition(CANCELLED, CANCELLED)).toBe(false);
  });

  it('refuses every move out of Cancelled — it is terminal, not a pause', () => {
    [...PIPELINE, CANCELLED].forEach((target) => {
      expect(canTransition(CANCELLED, target)).toBe(false);
    });
  });

  it('refuses every move out of the final stage', () => {
    [...PIPELINE, CANCELLED].forEach((target) => {
      expect(canTransition(FINAL_STAGE, target)).toBe(false);
    });
  });

  it('refuses any move back to the first stage — nothing precedes it', () => {
    [...PIPELINE.slice(1), CANCELLED].forEach((from) => {
      expect(canTransition(from, PIPELINE[0])).toBe(false);
    });
  });

  it('refuses a target that is not a stage at all', () => {
    expect(canTransition(PIPELINE[0], 'Sorting Socks')).toBe(false);
    expect(canTransition(PIPELINE[0], undefined)).toBe(false);
  });
});

describe('nextStages', () => {
  it('offers every later stage plus Cancelled, in pipeline order', () => {
    expect(nextStages(PIPELINE[0])).toEqual([...PIPELINE.slice(1), CANCELLED]);
  });

  it('offers only Cancelled from the stage just before the last', () => {
    const penultimate = PIPELINE[PIPELINE.length - 2];
    expect(nextStages(penultimate)).toEqual([FINAL_STAGE, CANCELLED]);
  });

  it('offers nothing from either terminal stage', () => {
    expect(nextStages(FINAL_STAGE)).toEqual([]);
    expect(nextStages(CANCELLED)).toEqual([]);
  });

  it('agrees with canTransition for every from/to pair', () => {
    const allStages = [...PIPELINE, CANCELLED];
    allStages.forEach((from) => {
      const offered = new Set(nextStages(from));
      allStages.forEach((to) => {
        expect(offered.has(to)).toBe(canTransition(from, to));
      });
    });
  });
});
