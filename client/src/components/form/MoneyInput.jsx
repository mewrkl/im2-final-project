// Numeric input with a fixed ₱ prefix, for every field that captures a peso
// amount (deposit override, refund amount, penalty rate, ...). Wraps the same
// visual language as TextInput so the two read as one input family, just with
// the currency symbol built in instead of repeated in copy around the field.
export default function MoneyInput({ className = '', ...rest }) {
  return (
    <div className="relative">
      <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-gray-500">
        ₱
      </span>
      <input
        type="number"
        step="0.01"
        min="0"
        className={`w-full rounded-md border border-gray-300 bg-white py-2 pr-3 pl-7 text-sm text-gray-900 placeholder:text-gray-500 focus-visible:border-accent-500 focus-visible:outline-2 focus-visible:outline-accent-500 disabled:bg-gray-100 disabled:text-gray-400 aria-invalid:border-red-400 aria-invalid:focus-visible:border-red-500 aria-invalid:focus-visible:outline-red-500 ${className}`}
        {...rest}
      />
    </div>
  );
}
