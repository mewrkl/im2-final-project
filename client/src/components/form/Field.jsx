import { useId, cloneElement, isValidElement } from 'react';

// Label + control + error slot. Wires id/aria attributes onto its single
// child control automatically so callers never have to keep ids in sync.
export default function Field({ label, error, required, children }) {
  const autoId = useId();
  const errorId = `${autoId}-error`;

  const control = isValidElement(children)
    ? cloneElement(children, {
        id: children.props.id ?? autoId,
        'aria-invalid': error ? true : undefined,
        'aria-describedby': error ? errorId : children.props['aria-describedby'],
      })
    : children;

  const controlId = isValidElement(control) ? control.props.id ?? autoId : autoId;

  return (
    <div className="flex flex-col gap-1.5">
      {label && (
        <label htmlFor={controlId} className="text-sm font-medium text-gray-700">
          {label}
          {required && (
            <span className="ml-0.5 text-red-600" aria-hidden="true">
              {' '}
              *
            </span>
          )}
        </label>
      )}
      {control}
      {error && (
        <p id={errorId} className="text-sm text-red-600" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
