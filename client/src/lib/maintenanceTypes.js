// Plain-language gloss for each maintenance type, shown beside the type picker
// in the create form. The four enum words (Preventive / Corrective / Cleaning /
// Calibration) are legible only to whoever already knows the taxonomy — a new
// staffer can't tell which one a given job is. These captions say what each
// means so the right one can be picked at booking time.
//
// Display-only, the same standing as maintenanceStages' STAGE_CAPTIONS and
// StatusBadge's tone map: the type LIST arrives from /api/enums (ADR-0004) and
// this file only says what each one means in English. A type with no entry
// renders without a caption rather than throwing, so a new type degrades
// quietly.
export const TYPE_CAPTIONS = {
  Preventive: 'Routine upkeep to stop problems before they happen.',
  Corrective: 'Fixing something that is broken or not working.',
  Cleaning: 'Removing dust, dirt, or debris (e.g. sensor or lens cleaning).',
  Calibration: 'Adjusting the unit so its settings or readings stay accurate.',
};

/** Caption for a maintenance type, or '' when the type has none. */
export function typeCaption(type) {
  return TYPE_CAPTIONS[type] ?? '';
}

export default TYPE_CAPTIONS;
