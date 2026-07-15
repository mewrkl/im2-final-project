import Modal from './Modal.jsx';
import DepositResolveBody from './DepositResolveBody.jsx';

/**
 * Deposit detail + resolve modal — shared by
 * Deposits.jsx (the queue's row-click detail) and RentalDetail.jsx (the
 * card's inline "Resolve deposit" button), so the return -> resolve flow
 * happens on one screen. Thin `<Modal>` shell around DepositResolveBody;
 * the title only needs `depositId`, known before the body's own fetch
 * resolves. `onResolved` wraps the body's callback so a successful
 * resolution or balance settlement both notifies the caller and closes the
 * modal — mirrors the old single-component behaviour exactly.
 */
export default function DepositResolveModal({ depositId, open, onClose, onResolved }) {
  const title = depositId ? `Deposit #${depositId}` : 'Deposit';

  return (
    <Modal open={open} onClose={onClose} title={title}>
      <DepositResolveBody
        depositId={depositId}
        open={open}
        onCancel={onClose}
        showSettleLink
        onResolved={(result) => {
          onResolved?.(result);
          onClose?.();
        }}
      />
    </Modal>
  );
}
