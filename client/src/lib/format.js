// Money and date formatting helpers. Dates are strings end-to-end
// (dateStrings: true on the server, ADR-0006) — never run Date arithmetic
// here, only string/Intl formatting of already-computed values.

const moneyFormatter = new Intl.NumberFormat('en-PH', {
  style: 'currency',
  currency: 'PHP',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatMoney(value) {
  const num = typeof value === 'string' ? Number(value) : value;
  if (num === null || num === undefined || Number.isNaN(num)) return '—';
  return moneyFormatter.format(num);
}

// Grouped decimals with NO currency symbol — '1,200.00'.
//
// Two callers need this. MoneyCell renders the symbol as its own element so
// amounts line up in a column, and the generated PDF cannot render '₱' at
// all: jsPDF's built-in fonts are Latin-1 and U+20B1 is outside it, so a
// string containing one is silently dropped from the page rather than
// substituted. Money columns there are bare figures with the unit stated once
// in the masthead, which is the usual convention for a financial table.
const amountFormatter = new Intl.NumberFormat('en-PH', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatAmount(value) {
  const num = typeof value === 'string' ? Number(value) : value;
  if (num === null || num === undefined || Number.isNaN(num)) return '—';
  return amountFormatter.format(num);
}

// Formats a 'YYYY-MM-DD' (optionally with a time part) string as
// 'Mon D, YYYY' without ever constructing a Date object for arithmetic.
export function formatDate(value) {
  if (!value) return '—';
  const datePart = String(value).slice(0, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(datePart);
  if (!match) return datePart;
  const [, year, month, day] = match;
  const monthNames = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
  ];
  const monthIndex = Number(month) - 1;
  const monthName = monthNames[monthIndex] ?? month;
  return `${monthName} ${Number(day)}, ${year}`;
}

// Formats a 'YYYY-MM-DD HH:MM:SS' string as 'Mon D, YYYY, h:mm AM/PM', or
// falls back to formatDate when the value carries no time part.
//
// Pure string work, like formatDate above, and for the same reason: the value
// is already local wall-clock as the server stored it (dateStrings: true), so
// handing it to `new Date()` would re-interpret it in the browser's timezone
// and shift the displayed time — an audit trail that misreports WHEN someone
// did something is worse than one with no times at all.
export function formatDateTime(value) {
  if (!value) return '—';
  const text = String(value);
  const timeMatch = /[ T](\d{2}):(\d{2})/.exec(text);
  const datePart = formatDate(text);
  if (!timeMatch) return datePart;

  const [, rawHour, minute] = timeMatch;
  const hour24 = Number(rawHour);
  const suffix = hour24 < 12 ? 'AM' : 'PM';
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${datePart}, ${hour12}:${minute} ${suffix}`;
}

// Today as YYYY-MM-DD on the LOCAL calendar, for date-input min/max bounds.
// The server re-checks every bound against its own CURDATE() and is the
// authoritative answer (ADR-0006: real date math lives in SQL); this exists so
// the picker greys out the same dates the server would reject.
//
// Must NOT use toISOString() — that is UTC, so in PHT (UTC+8) it reports
// yesterday between 00:00 and 08:00 local. That is fine for a min= bound (the
// lax direction rejects nothing) but silently wrong for a max= bound: Inventory's
// acquired-date gate would refuse a unit acquired today, for the first eight
// hours of every day, on a date the server accepts. Read the components
// locally so this agrees with the DB server's CURDATE().
export function todayIso() {
  const d = new Date();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${month}-${day}`;
}
