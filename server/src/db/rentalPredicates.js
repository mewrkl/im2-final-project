// Canonical SQL fragments for a rental's derived work-state, shared by
// db/rentals.js (the ?settlement= filters) and db/dashboard.js (the
// "Needs attention" arms and their counts).
//
// They live here because the dashboard SHOWS A COUNT and the Rentals page
// LISTS THE ROWS BEHIND IT: the dashboard caption links "2 balance owed"
// straight into ?settlement=balance_owed, so if the two modules each spelled
// the predicate out, the number and the list it opens could disagree — the
// count says 2, the page shows 1, and nothing is obviously broken. Sharing
// one string makes that class of drift unrepresentable.
//
// Every fragment is SELF-CONTAINED: each correlates to `r.rental_id` and
// opens its own subquery alias (`sd`, `slp`), never an alias from the
// enclosing FROM. That is what lets the same string sit in a filtered list's
// WHERE, in an ungrouped COUNT with no join at all, and inside an exclusion
// clause on a query that joins Deposits for unrelated reasons.
//
// EXISTS rather than a JOIN throughout, so a rental can never fan out into
// duplicate rows even if `uq_deposit_rental` / `uq_penalty_rental` ever
// changed.

// 'Returned' is the ONLY closed state — ADR-0023 trimmed the lifecycle, and
// deposits.service.js's RESOLVABLE_RENTAL_STATUSES matches.
//
// KNOWN NARROWNESS, deliberately left alone: RESOLVABLE_RENTAL_STATUSES also
// admits 'Cancelled', and shared/enums.js describes rentalSettlement as
// partitioning "Returned/Cancelled". Widening this to match would make a
// Cancelled rental carrying no deposit row at all satisfy `completed`
// ("closed AND no Held AND no Outstanding"), which it plainly is not. No
// Cancelled rental currently has a deposit row, so the two readings select
// identical rows today; fixing the enums comment is the correct repair, not
// widening this predicate.
export const CLOSED_RENTAL_CONDITION = `r.status = 'Returned'`;

export const OVERDUE_CONDITION = `r.status = 'Overdue'`;

export const HELD_DEPOSIT_EXISTS = `EXISTS (
  SELECT 1 FROM Deposits sd WHERE sd.rental_id = r.rental_id AND sd.status = 'Held')`;

export const OUTSTANDING_DEPOSIT_EXISTS = `EXISTS (
  SELECT 1 FROM Deposits sd WHERE sd.rental_id = r.rental_id AND sd.uncovered_status = 'Outstanding')`;

// An undecided penalty. ADR-0018: the penalty is decided BEFORE the deposit
// settles, so a Held deposit sitting behind a Pending penalty is blocked on a
// decision, not on the money.
export const PENDING_PENALTY_EXISTS = `EXISTS (
  SELECT 1 FROM Late_Penalties slp WHERE slp.rental_id = r.rental_id AND slp.status = 'Pending')`;

// The "needs attention" classes. Overdue is OVERDUE_CONDITION above.
//
// UNSETTLED (a Returned rental whose deposit is still Held) and BALANCE_OWED
// (a Returned rental whose deposit resolved with an Outstanding shortfall) are
// mutually exclusive: a Held deposit's uncovered_status is NULL, so Held and
// Outstanding can't both hold for one row (app-enforced, see the note at
// SETTLEMENT_STATE_COLUMN below). OVERDUE_CONDITION requires a rental status
// the other two exclude. So their counts may be summed — which is exactly what
// the dashboard's attention total does.
//
// PENALTY_PENDING is a strict SUBSET of UNSETTLED (Held AND an undecided
// penalty). The dashboard's attention queue counts the broader UNSETTLED
// (every still-Held deposit is work waiting to be settled); PENALTY_PENDING
// stays exported for the Rentals page's ?settlement=penalty_pending deep-link
// drill-in only.
export const UNSETTLED_CONDITION = `(${CLOSED_RENTAL_CONDITION} AND ${HELD_DEPOSIT_EXISTS})`;

export const PENALTY_PENDING_CONDITION = `(${CLOSED_RENTAL_CONDITION} AND ${HELD_DEPOSIT_EXISTS} AND ${PENDING_PENALTY_EXISTS})`;

export const BALANCE_OWED_CONDITION = `(${CLOSED_RENTAL_CONDITION} AND ${OUTSTANDING_DEPOSIT_EXISTS})`;

// Per-row twin of db/rentals.js's SETTLEMENT_CONDITIONS: the most specific
// settlement state a closed (Returned) rental is in — 'balance_owed',
// 'unsettled', or 'completed' — and NULL for a still-open (Active/Overdue)
// rental. Lives here, beside the fragments it is built from, because it is now
// shared by four read paths that all need to SHOW the same derived word a
// rental's ?settlement= slice would file it under: the rentals list
// (Rentals/Customer pages), the deposits ledger, the single-rental
// header/receipt, and the rental-history report. One string, so a row's badge
// can never disagree with the slice that lists it.
//
// Display-only: the stored 'Returned' stays the physical fact (gear came back,
// ADR-0022/0023); this is money state derived from the Deposit at read time.
// Every branch is a self-contained EXISTS correlated to r.rental_id, so the
// column drops into any query that exposes the `r` alias, join or no join.
// Outstanding is tested BEFORE Held (ADR-0033) so an escalated row badges as
// the escalation even if the app-enforced Held⇒no-uncovered invariant is ever
// violated, rather than hiding money owed.
export const SETTLEMENT_STATE_COLUMN = `CASE
    WHEN NOT (${CLOSED_RENTAL_CONDITION}) THEN NULL
    WHEN ${OUTSTANDING_DEPOSIT_EXISTS} THEN 'balance_owed'
    WHEN ${HELD_DEPOSIT_EXISTS} THEN 'unsettled'
    ELSE 'completed'
  END AS settlement_state`;

export default {
  CLOSED_RENTAL_CONDITION,
  OVERDUE_CONDITION,
  HELD_DEPOSIT_EXISTS,
  OUTSTANDING_DEPOSIT_EXISTS,
  PENDING_PENALTY_EXISTS,
  UNSETTLED_CONDITION,
  PENALTY_PENDING_CONDITION,
  BALANCE_OWED_CONDITION,
  SETTLEMENT_STATE_COLUMN,
};
