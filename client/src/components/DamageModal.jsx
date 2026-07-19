import Modal from './Modal.jsx';
import DamageBody from './DamageBody.jsx';

/**
 * Damage assessment modal — thin `<Modal>` shell around `DamageBody`
 * (record-damage form, or read-only assessment detail when `assessmentId`
 * is supplied). The title only needs `assessmentId`/`viewMode`, both
 * available as props before the body's own fetch resolves, so it's
 * computed here rather than threaded back up from the body's state.
 */
export default function DamageModal({ open, onClose, onCreated, onVoided, line, assessmentId }) {
  const viewMode = assessmentId != null;
  const title = viewMode ? `Damage assessment #${assessmentId}` : 'Record damage';

  return (
    <Modal open={open} onClose={onClose} title={title}>
      <DamageBody
        open={open}
        line={line}
        assessmentId={assessmentId}
        onCreated={onCreated}
        onVoided={onVoided}
        onCancel={onClose}
      />
    </Modal>
  );
}
