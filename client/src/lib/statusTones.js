// THE single source of status → color, for every surface that colors a
// status: badge chips (StatusBadge), chart fills (StatusDonut,
// HorizontalMoneyBars, CompositionStrip, the dashboard's donut), and
// summary-card accents (SummaryCard's dot + count tint). One status, one
// tone, everywhere — a status may never wear different colors on
// different pages.
//
// This file replaces lib/chartColors.js and absorbs StatusBadge's old
// TONE_BY_VALUE. It is the ONE place besides tests where enum literal
// strings may appear (display-only styling, not an option source;
// Select's options still come exclusively from useEnums()).
//
// Restraint rules encoded here, not left to call sites:
// - Only `urgent` tints a card's big number (count class); every other
//   tone marks the card with just an 8px dot.
// - Non-urgent operational states are blue/gray so the red/amber that
//   matters stays rare enough to pop.

export const TONES = {
  good: {
    hex: '#0ca30c',
    badge: 'bg-green-50 text-green-700 ring-1 ring-inset ring-green-600/20',
    dot: 'bg-[#0ca30c]',
    count: 'text-gray-900',
  },
  attention: {
    hex: '#fab219',
    badge: 'bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-600/20',
    dot: 'bg-[#fab219]',
    count: 'text-gray-900',
  },
  urgent: {
    hex: '#dc2626',
    badge: 'bg-red-50 text-red-700 ring-1 ring-inset ring-red-600/20',
    dot: 'bg-[#dc2626]',
    count: 'text-red-600',
  },
  operational: {
    hex: '#2a78d6',
    badge: 'bg-blue-50 text-blue-700 ring-1 ring-inset ring-blue-600/20',
    dot: 'bg-[#2a78d6]',
    count: 'text-gray-900',
  },
  closed: {
    hex: '#898781',
    badge: 'bg-gray-100 text-gray-600 ring-1 ring-inset ring-gray-500/15',
    dot: 'bg-gray-400',
    count: 'text-gray-500',
  },
};

// Every UI-visible enum value (plus derived labels the dashboard and
// settlement views compute) → semantic tone.
export const STATUS_TONE = {
  // good — healthy / successfully closed with nothing owed
  Available: 'good',
  Active: 'good',
  Returned: 'good',
  'Full Refund': 'good',
  Completed: 'good',
  Resolved: 'good',
  Good: 'good',
  Paid: 'good',

  // operational — ordinary states of business, nothing to act on.
  // Rented Out / Scheduled / Partial Refund deliberately moved here from
  // amber: none of them is a warning, and shrinking the amber population
  // is what lets real attention states pop.
  'Rented Out': 'operational',
  Scheduled: 'operational',
  'Partial Refund': 'operational',

  // attention — open work or money awaiting a decision
  Held: 'attention',
  Pending: 'attention',
  'In Progress': 'attention',
  Diagnosing: 'attention',
  'Awaiting Parts': 'attention',
  Testing: 'attention',
  // Open work, not terminal — moved from gray.
  'Under Maintenance': 'attention',
  Outstanding: 'attention',
  Damaged: 'attention',
  Minor: 'attention',
  Moderate: 'attention',
  // Derived dashboard-only labels (computed in server/src/db/dashboard.js)
  'Due today': 'attention',
  'Penalty pending': 'attention',
  // Derived rental-row settlement label (lib/settlement.js). The dashboard's
  // Recent feed now badges a still-Held closed rental 'Unsettled' too (it used
  // to say 'Awaiting settlement'), so one word covers every surface.
  Unsettled: 'attention',
  unsettled: 'attention', // rentalSettlement query key
  // Balance owed deliberately moved here from red: a receivable awaiting
  // collection is money attention, not an emergency — red stays reserved
  // for gear still in the wrong hands (Overdue) and losses.
  'Balance owed': 'attention',
  balance_owed: 'attention', // rentalSettlement query key

  // urgent — money being lost or a customer in the wrong
  Overdue: 'urgent',
  Forfeited: 'urgent',
  Severe: 'urgent',
  'Total Loss': 'urgent',
  Lost: 'urgent',

  // closed — terminal states that are not failures.
  // Retired deliberately moved here from red: a retired unit is
  // end-of-life bookkeeping, not an alarm.
  Cancelled: 'closed',
  Waived: 'closed',
  Retired: 'closed',
  Inactive: 'closed',
  'Written Off': 'closed',
  // A fully settled rental is a closed ledger line, not a health signal —
  // its card and count sit neutral. (The capital 'Completed' maintenance
  // stage above keeps green until the cross-page sweep rules on it.)
  completed: 'closed', // rentalSettlement query key
};

// The four mid-pipeline maintenance stages are all honest "attention",
// but they share one donut — identical amber slices would be unreadable.
// A within-amber lightness ramp keeps the family (badges stay plain
// amber chips; the chip text disambiguates) while the donut reads as
// pipeline progression. Each status still has exactly ONE chart hex.
export const CHART_HEX_OVERRIDES = {
  Diagnosing: '#fcd34d', // lightest — earliest
  'Awaiting Parts': '#fab219', // base amber
  'In Progress': '#d97706',
  Testing: '#a16207', // darkest — nearly done
};

// Collection methods are categorical, not semantic — they carry no
// urgency, so they stay in the app's own accent family (quiet), with the
// labels doing the identifying.
export const CATEGORY_CHART_COLORS = {
  Cash: '#2955c7', // accent-600
  GCash: '#7fa6e5', // accent-300
  Unrecorded: '#cbd5e1', // gray-300
};

export function toneOf(value) {
  return STATUS_TONE[value] ?? 'closed';
}

export function chartColor(value) {
  return CHART_HEX_OVERRIDES[value] ?? TONES[toneOf(value)].hex;
}

// Drop-in replacements for the old lib/chartColors.js exports — same
// name → hex shape existing `colors={STATUS_CHART_COLORS}` sites expect.
export const STATUS_CHART_COLORS = Object.fromEntries(
  Object.keys(STATUS_TONE).map((value) => [value, chartColor(value)])
);
export const CHART_FALLBACK_COLOR = TONES.closed.hex;
