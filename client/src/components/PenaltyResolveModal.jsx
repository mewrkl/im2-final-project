import Modal from './Modal.jsx';
import PenaltyResolveBody from './PenaltyResolveBody.jsx';

/**
 * Penalty detail + resolve modal — shared by
 * Penalties.jsx and RentalDetail.jsx. Thin `<Modal>` shell around
 * PenaltyResolveBody; the title only needs `penaltyId`, known before the
 * body's own fetch resolves. `onResolved` wraps the body's callback so a
 * successful resolution both notifies the caller and closes the modal —
 * mirrors the old single-component behaviour exactly.
 */
export default function PenaltyResolveModal({ penaltyId, open, onClose, onResolved }) {
  const title = penaltyId ? `Penalty #${penaltyId}` : 'Penalty';

  return (
    <Modal open={open} onClose={onClose} title={title}>
      <PenaltyResolveBody
        penaltyId={penaltyId}
        open={open}
        onCancel={onClose}
        onResolved={(result) => {
          onResolved?.(result);
          onClose?.();
        }}
      />
    </Modal>
  );
}
