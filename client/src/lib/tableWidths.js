// Shared column-track widths (rem) for Table column configs, so the same kind
// of column (a date, a peso amount, a status pill) is the same width on every
// page and sibling tables on one page align exactly.
export const COL = {
  id: 6,       // '#1234' plus short headers: ID / Rental / Penalty / Deposit / Log
  serial: 10,  // 'CAM-2024-0018'; also masked gov-ID values
  date: 9,     // 'Sep 28, 2026' plus the longest header 'EXPECTED RETURN'
  money: 8,    // '₱123,456.00' right-aligned
  status: 10,  // StatusBadge pill up to 'Under Maintenance'
  stage: 11,   // maintenance stage: the 'Awaiting Parts' pill with a '3 of 6'
               // counter stacked under it — one step wider than status so the
               // longest stage name never wraps its pill

  count: 6,    // small centered integers: Items / Days / Units
  days: 7,     // fits the 'DAYS LATE' header on one line; wider than count because
               // the header is the constraint here, not the 1-2 digit value
  actions: 11, // right-aligned button cells ('Change status', 'Record damage')
  phone: 9,    // '0917 555 1234'
};

// Floor (rem) a flexible (width-less) column contributes to the table's
// computed min-width, so fixed tracks can never crush prose columns to zero.
export const FLEX_MIN = 10;
