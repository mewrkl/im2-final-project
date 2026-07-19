// Chart fills for status-like enum values — the same tone families
// StatusBadge's TONE_BY_VALUE assigns to these words (green = good,
// amber = attention, red = alert, gray = terminal/idle, blue = ordinary
// operational state), rendered as chart fills instead of chip tints.
//
// Where several statuses in ONE chart share a badge tone (e.g. Deposits'
// Held and Partial Refund are both amber chips), the chart needs
// distinguishable slices, so the less-urgent of the pair borrows the
// neutral operational blue — the legend label, not the hue, carries the
// exact meaning.
//
// The four Inventory values duplicate Dashboard.jsx's FLEET_COLORS
// byte-for-byte (that file is uncommitted owner WIP and must not be
// edited to import from here yet — unify the two maps once the WIP
// lands).
export const STATUS_CHART_COLORS = {
  // Inventory.availability
  Available: '#0ca30c',
  'Rented Out': '#2a78d6',
  'Under Maintenance': '#fab219',
  Retired: '#898781',
  // Rentals.status
  Active: '#0ca30c',
  Overdue: '#dc2626',
  Returned: '#2a78d6',
  Reserved: '#898781',
  Cancelled: '#c7c5c0',
  // Deposits.status
  Held: '#fab219',
  'Full Refund': '#0ca30c',
  'Partial Refund': '#2a78d6',
  Forfeited: '#dc2626',
  // Late_Penalties.status
  Pending: '#fab219',
  Resolved: '#0ca30c',
  Waived: '#898781',
  // Maintenance_Logs.status ('Scheduled' is an amber chip, but sits next
  // to the amber 'In Progress' in the same donut — it takes the queued/
  // operational blue instead)
  Scheduled: '#2a78d6',
  'In Progress': '#fab219',
  Completed: '#0ca30c',
};

// Fallback fill for a value the map doesn't know (same muted gray the
// dashboard's fleet donut falls back to).
export const CHART_FALLBACK_COLOR = '#898781';
