import Button from '../Button.jsx';

export default function FormActions({
  onCancel,
  submitLabel = 'Save',
  cancelLabel = 'Cancel',
  pending = false,
  submitDisabled = false,
}) {
  return (
    <div className="flex justify-end gap-3 pt-2">
      {onCancel && (
        <Button type="button" variant="secondary" onClick={onCancel} disabled={pending}>
          {cancelLabel}
        </Button>
      )}
      <Button type="submit" variant="primary" loading={pending} disabled={submitDisabled}>
        {submitLabel}
      </Button>
    </div>
  );
}
