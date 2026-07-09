import Spinner from './Spinner.jsx';

// Disabled states use a neutral gray for primary/danger rather than a paler
// tint of the action color — a light blue or light red button still reads as
// "click me", while gray reliably reads as "not available right now".
const VARIANT_CLASSES = {
  primary: 'bg-accent-600 text-white hover:bg-accent-700 focus-visible:outline-accent-600 disabled:bg-gray-200 disabled:text-gray-400',
  secondary: 'bg-white text-gray-700 border border-gray-300 hover:bg-gray-50 disabled:bg-gray-50 disabled:text-gray-400',
  danger: 'bg-red-600 text-white hover:bg-red-700 disabled:bg-gray-200 disabled:text-gray-400',
  ghost: 'bg-transparent text-gray-600 hover:bg-gray-100 disabled:text-gray-300',
};

export default function Button({
  variant = 'primary',
  loading = false,
  disabled = false,
  className = '',
  children,
  type = 'button',
  icon = null,
  ...rest
}) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={`inline-flex items-center justify-center gap-2 rounded-md px-4 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed ${VARIANT_CLASSES[variant]} ${className}`}
      {...rest}
    >
      {loading && <Spinner size="sm" />}
      {children}
      {icon}
    </button>
  );
}
