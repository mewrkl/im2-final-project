// Colored pill mapping known enum values to a display tone. This is the ONE
// place besides tests where enum literal strings may appear (display-only
// styling, not an option source; Select's options still come exclusively
// from useEnums()).

const TONE_BY_VALUE = {
  // green
  Available: 'green',
  Active: 'green',
  Returned: 'green',
  'Full Refund': 'green',
  Completed: 'green',
  Resolved: 'green',
  Good: 'green',
  Paid: 'green',
  // amber
  'Rented Out': 'amber',
  Held: 'amber',
  Pending: 'amber',
  'In Progress': 'amber',
  Scheduled: 'amber',
  // The maintenance pipeline's three middle stages — all "open work, nothing
  // wrong", the same family as Scheduled/In Progress they sit between.
  Diagnosing: 'amber',
  'Awaiting Parts': 'amber',
  Testing: 'amber',
  'Partial Refund': 'amber',
  Damaged: 'amber',
  Minor: 'amber',
  Moderate: 'amber',
  Outstanding: 'amber',
  // Derived dashboard-only labels (never a DB enum value, computed in
  // server/src/db/dashboard.js): a rental due back today, and a Held deposit
  // still awaiting a settlement decision — same tone family as their nearest
  // real-enum cousins (Pending, Held) above.
  'Due today': 'amber',
  'Awaiting settlement': 'amber',
  'Penalty pending': 'amber',
  // Derived rental-row settlement label (lib/settlement.js) — same state
  // the dashboard calls 'Awaiting settlement' above; unify the two words
  // once the in-flight dashboard work lands.
  Unsettled: 'amber',
  // red
  Overdue: 'red',
  Forfeited: 'red',
  Severe: 'red',
  'Total Loss': 'red',
  Lost: 'red',
  Retired: 'red',
  // A settled deposit that still left the customer owing money — the same
  // urgency family as Overdue/Forfeited above.
  'Balance owed': 'red',
  // gray
  // 'Cancelled' left the rental enum with ADR-0023, but it is a live
  // maintenance stage again (ADR-0024): a job called off before it finished.
  // Gray is right for both — a terminal state that is not a failure.
  Cancelled: 'gray',
  Waived: 'gray',
  'Under Maintenance': 'gray',
  Inactive: 'gray',
  'Written Off': 'gray',
};

const ROLE_TONE = {
  Administrator: 'accent',
  Staff: 'gray',
};

const TONE_CLASSES = {
  green: 'bg-green-50 text-green-700 ring-1 ring-inset ring-green-600/20',
  amber: 'bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-600/20',
  red: 'bg-red-50 text-red-700 ring-1 ring-inset ring-red-600/20',
  gray: 'bg-gray-100 text-gray-600 ring-1 ring-inset ring-gray-500/15',
  accent: 'bg-accent-50 text-accent-700 ring-1 ring-inset ring-accent-600/20',
};

export default function StatusBadge({ value, kind }) {
  const tone = kind === 'role' ? ROLE_TONE[value] ?? 'gray' : TONE_BY_VALUE[value] ?? 'gray';
  const toneClass = TONE_CLASSES[tone] ?? TONE_CLASSES.gray;

  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${toneClass}`}
    >
      {value}
    </span>
  );
}
