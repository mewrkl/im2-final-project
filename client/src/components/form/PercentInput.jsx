// Numeric input with a fixed % suffix, for fields that capture a percentage
// rate (the house deposit rate, a per-category deposit override; ADR-0013).
// Mirrors MoneyInput's visual language so the two read as one input family —
// the only differences are the adornment sits on the RIGHT (a trailing %,
// not a leading ₱) and the value is bounded 0–100.
export default function PercentInput({ className = '', ...rest }) {
  return (
    <div className="relative">
      <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-gray-500">
        %
      </span>
      <input
        type="number"
        step="0.01"
        min="0"
        max="100"
        className={`w-full rounded-md border border-gray-300 bg-white py-2 pr-7 pl-3 text-sm text-gray-900 placeholder:text-gray-500 focus-visible:border-accent-500 focus-visible:outline-2 focus-visible:outline-accent-500 disabled:bg-gray-100 disabled:text-gray-400 aria-invalid:border-red-400 aria-invalid:focus-visible:border-red-500 aria-invalid:focus-visible:outline-red-500 ${className}`}
        {...rest}
      />
    </div>
  );
}
