// Display vocabulary for the derived rental settlement states — the
// lowercase keys are the server's ENUMS.rentalSettlement (?settlement=
// query values and list rows' `settlement_state`), the labels are what
// cards, pills, table titles, and row badges all show. One map so the
// words can't drift between surfaces.
export const SETTLEMENT_LABELS = {
  unsettled: 'Unsettled',
  balance_owed: 'Balance owed',
  completed: 'Completed',
};

// What a rental row's status badge should SAY: a Returned rental wears its
// settlement state (Unsettled / Balance owed / Completed — derived
// server-side from the same predicates the ?settlement= filter uses, so a
// row's badge always matches the slice that lists it); Active/Overdue rows
// (settlement_state NULL) keep the stored status word. Display-only — the
// stored 'Returned' stays the physical fact in the DB (ADR-0022/0023).
export function rentalDisplayStatus(row) {
  return (row.settlement_state && SETTLEMENT_LABELS[row.settlement_state]) || row.status;
}
