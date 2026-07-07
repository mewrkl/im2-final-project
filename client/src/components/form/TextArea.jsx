export default function TextArea({ className = '', rows = 3, ...rest }) {
  return (
    <textarea
      rows={rows}
      className={`w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 placeholder:text-gray-500 focus-visible:border-accent-500 focus-visible:outline-2 focus-visible:outline-accent-500 disabled:bg-gray-100 disabled:text-gray-400 aria-invalid:border-red-400 aria-invalid:focus-visible:border-red-500 aria-invalid:focus-visible:outline-red-500 ${className}`}
      {...rest}
    />
  );
}
