import { formatAmount } from '../lib/format.js';

// Accounting-style money cell: the ₱ symbol sits at a fixed position on the
// LEFT of the box, digits right-aligned, so amounts stacked in a column line
// up under each other — a plain right-aligned "₱1,400.00" string floats the
// symbol at a different x per row depending on the digit count.
//
// The box is width-capped and pushed to the right of its cell (ml-auto)
// rather than filling the whole cell. In a dense table the money column sits
// at its ~6rem token width and the cap never bites, so those cells are
// unchanged. But a table with only a couple of columns (Revenue's Period +
// Revenue, Recovery's rollups) is table-fixed with lots of leftover width,
// which the browser pours into every column — blowing the money cell out to
// ~30rem and stranding the ₱ a screen away from its digits. The cap holds the
// symbol-to-figure gap to the same span it has in the dense tables; because
// every capped box is the same width and right-aligned, the ₱ still align
// down the column. 6rem matches COL.money's content width ("₱123,456.00").
//
// The digits come from lib/format's formatAmount, shared with the PDF export
// so one figure reads identically on screen and on the generated page.
export default function MoneyCell({ value }) {
  const num = typeof value === 'string' ? Number(value) : value;
  if (num === null || num === undefined || Number.isNaN(num)) return '—';

  return (
    <span className="ml-auto flex w-full max-w-[6rem] items-baseline justify-between gap-2 tabular-nums">
      <span className="text-gray-500">₱</span>
      <span>{formatAmount(num)}</span>
    </span>
  );
}
