export default function Checkbox({ label, className = '', id, ...rest }) {
  return (
    <label htmlFor={id} className={`inline-flex items-center gap-2 text-sm text-gray-700 ${className}`}>
      <input
        type="checkbox"
        id={id}
        className="h-4 w-4 rounded border-gray-300 text-accent-600 focus-visible:outline-2 focus-visible:outline-accent-500"
        {...rest}
      />
      {label}
    </label>
  );
}
