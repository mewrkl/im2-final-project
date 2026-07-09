import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import ScannerModal from './ScannerModal.jsx';
import * as inventoryApi from '../api/inventory.js';
import { ApiError } from '../api/client.js';

vi.mock('../api/inventory.js', () => ({
  getInventoryBySerial: vi.fn(),
}));

// qr-scanner needs a real camera/worker in the browser — stub it so these
// tests exercise only the manual-input path (also the USB-scanner-gun path).
vi.mock('qr-scanner', () => ({
  default: class MockQrScanner {
    static hasCamera = vi.fn().mockResolvedValue(false);
    start = vi.fn().mockResolvedValue(undefined);
    stop = vi.fn();
    destroy = vi.fn();
  },
}));

const UNIT = {
  inventory_id: 3,
  category_id: 1,
  category_name: 'Camera Bodies',
  serial_number: 'NK-Z6M3-003',
  model: 'Z6 III',
  brand: 'Nikon',
  daily_rate: '1000.00',
  deposit_amount: '13000.00',
  availability: 'Available',
};

async function submitSerial(user, serial) {
  await user.type(screen.getByLabelText('Serial number'), serial);
  await user.click(screen.getByRole('button', { name: 'Look up' }));
}

describe('ScannerModal manual-input path', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('submitting a serial resolves the unit and calls onResolved', async () => {
    const user = userEvent.setup();
    inventoryApi.getInventoryBySerial.mockResolvedValue(UNIT);
    const onResolved = vi.fn().mockResolvedValue(undefined);

    render(<ScannerModal open onClose={vi.fn()} onResolved={onResolved} />);

    await submitSerial(user, 'NK-Z6M3-003');

    expect(inventoryApi.getInventoryBySerial).toHaveBeenCalledWith('NK-Z6M3-003');
    expect(onResolved).toHaveBeenCalledWith(UNIT);
  });

  it('a 404 from the API shows an inline error and keeps the modal open', async () => {
    const user = userEvent.setup();
    inventoryApi.getInventoryBySerial.mockRejectedValue(new ApiError(404, 'No unit with this serial number'));
    const onResolved = vi.fn();

    render(<ScannerModal open onClose={vi.fn()} onResolved={onResolved} />);

    await submitSerial(user, 'NO-SUCH-SERIAL');

    expect(await screen.findByRole('alert')).toHaveTextContent('No unit with serial "NO-SUCH-SERIAL".');
    expect(onResolved).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('a parent onResolved rejection surfaces its message inline and keeps scanning', async () => {
    const user = userEvent.setup();
    inventoryApi.getInventoryBySerial.mockResolvedValue(UNIT);
    const onResolved = vi.fn().mockRejectedValue(new Error('NK-Z6M3-003 is Rented Out'));

    render(<ScannerModal open onClose={vi.fn()} onResolved={onResolved} />);

    await submitSerial(user, 'NK-Z6M3-003');

    expect(await screen.findByRole('alert')).toHaveTextContent('NK-Z6M3-003 is Rented Out');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
});
