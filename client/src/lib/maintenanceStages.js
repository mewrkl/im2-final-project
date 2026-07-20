// Plain-language gloss for each maintenance stage, shown beneath the stage
// tracker. Without it, the difference between 'Diagnosing', 'In Progress' and
// 'Testing' is legible only to whoever wrote the ENUM — the stage names are
// short enough to fit a badge, which is exactly what makes them ambiguous.
//
// Display-only, the same standing as StatusBadge's tone map and chartColors'
// fills: the stage LIST arrives from /api/enums (ADR-0004) and this file only
// says what each one means in English. A stage with no entry renders without
// a caption rather than throwing, so a new stage degrades quietly.
export const STAGE_CAPTIONS = {
  Scheduled: 'Booked in. Work has not started.',
  Diagnosing: 'A technician is finding out what is wrong.',
  'Awaiting Parts': 'Waiting on a part before work can continue.',
  'In Progress': 'The repair itself is underway.',
  Testing: 'Repair done — checking the unit works before release.',
  Completed: 'Finished. The unit is back in the rentable pool.',
  Cancelled: 'Called off. The unit is released without repair.',
};

/** Caption for a stage, or '' when the stage has none. */
export function stageCaption(stage) {
  return STAGE_CAPTIONS[stage] ?? '';
}

// Captions for the two statuses a log may be OPENED at (the
// maintenanceCreateStatuses whitelist). Deliberately not the same as
// STAGE_CAPTIONS above: at create time the choice carries a consequence the
// tracker can't take back. Moves are forward-only (ADR-0024), so opening a log
// straight at 'In Progress' permanently skips Diagnosing and Awaiting Parts —
// they render as "skipped", never done. This spells that out where the choice
// is made, not after the fact.
export const CREATE_STATUS_CAPTIONS = {
  Scheduled: 'Booked in. Work starts at the first stage.',
  'In Progress':
    'Repair is already underway — the Diagnosing and Awaiting Parts stages will be marked skipped.',
};

export default STAGE_CAPTIONS;
