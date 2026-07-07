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
