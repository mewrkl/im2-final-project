// Display vocabulary for the derived rental settlement states — the
// lowercase keys are the server's ENUMS.rentalSettlement (?settlement=
// query values and list rows' `settlement_state`), the labels are what
// cards, pills, table titles, and row badges all show. One map so the
// words can't drift between surfaces.
export const SETTLEMENT_LABELS = {
  unsettled: 'Unsettled',
  balance_owed: 'Balance owed',
  // Deep-link only — the Dashboard's "Needs attention" breakdown routes
  // here. It gets a label so ?settlement=penalty_pending renders a real
  // heading instead of falling back to 'All', but no pill (see
  // Rentals.jsx FILTERS): it is a subset of Unsettled, not a sibling.
  // `settlement_state` never carries this value, so no row badge uses it.
  penalty_pending: 'Penalty pending',
  completed: 'Completed',
};

// What a rental's status badge should SAY: a Returned rental wears its
// settlement state (Unsettled / Balance owed / Completed — derived
// server-side from the same predicates the ?settlement= filter uses, so the
// word always matches the slice that would list the rental); an Active/Overdue
// rental (settlement_state NULL) keeps its stored status word. Display-only —
// the stored 'Returned' stays the physical fact in the DB (ADR-0022/0023).
//
// `settlementStatusLabel` is the primitive: it takes the raw rental status and
// the derived settlement_state explicitly, for surfaces that carry the rental
// status under a different key than `status` (the Deposits ledger's
// `rental_status`, the resolve modal's `deposit.rental_status`).
export function settlementStatusLabel(status, settlementState) {
  return (settlementState && SETTLEMENT_LABELS[settlementState]) || status;
}

// The row-shaped convenience wrapper — every rentals-LIST row exposes `status`
// and `settlement_state` directly, so the pages that list rentals pass the row.
export function rentalDisplayStatus(row) {
  return settlementStatusLabel(row.status, row.settlement_state);
}
