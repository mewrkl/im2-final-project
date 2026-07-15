// Accounting-style money cell: the ₱ symbol sits at a fixed position on the
// LEFT of the cell, digits right-aligned, so amounts stacked in a column line
// up under each other — a plain right-aligned "₱1,400.00" string floats the
// symbol at a different x per row depending on the digit count.
const amountFormatter = new Intl.NumberFormat('en-PH', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export default function MoneyCell({ value }) {
  const num = typeof value === 'string' ? Number(value) : value;
  if (num === null || num === undefined || Number.isNaN(num)) return '—';

  return (
    <span className="flex items-baseline justify-between gap-2 tabular-nums">
      <span className="text-gray-500">₱</span>
      <span>{amountFormatter.format(num)}</span>
    </span>
  );
}
