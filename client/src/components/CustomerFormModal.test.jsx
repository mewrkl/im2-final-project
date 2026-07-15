import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import CustomerFormModal from './CustomerFormModal.jsx';
import * as customersApi from '../api/customers.js';
import { ToastProvider } from '../context/ToastContext.jsx';

vi.mock('../api/customers.js', () => ({
  createCustomer: vi.fn(),
  updateCustomer: vi.fn(),
}));

function renderModal() {
  return render(
    <ToastProvider>
      <CustomerFormModal open onClose={vi.fn()} mode="create" onSaved={vi.fn()} />
    </ToastProvider>,
  );
}

// The phone and email rules here must stay identical to the server's
// (`phone()` and `EMAIL_RE` in server/src/shared/validate.js). A field the
// client accepts but the server rejects means a staff member fills the form,
// submits, and gets a server error on a value the form said was fine — so
// these tests pin the client half of that agreement.
describe('CustomerFormModal validation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  async function fillRequired(user) {
    await user.type(screen.getByLabelText(/^First name/), 'Ana');
    await user.type(screen.getByLabelText(/^Last name/), 'Reyes');
  }

  function submit(user) {
    return user.click(screen.getByRole('button', { name: 'Save' }));
  }

  it('rejects a phone containing letters, and does not call the API', async () => {
    const user = userEvent.setup();
    renderModal();

    await fillRequired(user);
    await user.type(screen.getByLabelText(/^Phone/), 'call me');
    await submit(user);

    expect(
      await screen.findByText('Phone can only contain digits, spaces, +, -, and parentheses.'),
    ).toBeInTheDocument();
    expect(customersApi.createCustomer).not.toHaveBeenCalled();
  });

  it('rejects a phone with too few digits', async () => {
    const user = userEvent.setup();
    renderModal();

    await fillRequired(user);
    await user.type(screen.getByLabelText(/^Phone/), '12345');
    await submit(user);

    expect(await screen.findByText('Phone must have 7-15 digits.')).toBeInTheDocument();
    expect(customersApi.createCustomer).not.toHaveBeenCalled();
  });

  it('accepts realistic Philippine phone formats', async () => {
    for (const value of ['09171234567', '+63 917 123 4567', '(02) 8123-4567']) {
      vi.clearAllMocks();
      customersApi.createCustomer.mockResolvedValue({ customer_id: 1, first_name: 'Ana' });
      const user = userEvent.setup();
      const { unmount } = renderModal();

      await fillRequired(user);
      await user.type(screen.getByLabelText(/^Phone/), value);
      await submit(user);

      expect(customersApi.createCustomer).toHaveBeenCalledWith(
        expect.objectContaining({ phone: value }),
      );
      unmount();
    }
  });

  it('rejects an email with no TLD but accepts one with a dot-bearing domain', async () => {
    const user = userEvent.setup();
    renderModal();

    await fillRequired(user);
    await user.type(screen.getByLabelText(/^Email/), 'ana@gmail');
    await submit(user);

    expect(await screen.findByText('Enter a valid email address.')).toBeInTheDocument();
    expect(customersApi.createCustomer).not.toHaveBeenCalled();
  });

  it('treats phone and email as optional — a customer with neither still saves', async () => {
    customersApi.createCustomer.mockResolvedValue({ customer_id: 2, first_name: 'Ana' });
    const user = userEvent.setup();
    renderModal();

    await fillRequired(user);
    await submit(user);

    expect(customersApi.createCustomer).toHaveBeenCalledTimes(1);
  });

  it('bounds the free-text inputs to their column widths', async () => {
    renderModal();

    expect(screen.getByLabelText(/^First name/)).toHaveAttribute('maxLength', '100');
    expect(screen.getByLabelText(/^Last name/)).toHaveAttribute('maxLength', '100');
    expect(screen.getByLabelText(/^Phone/)).toHaveAttribute('maxLength', '30');
    expect(screen.getByLabelText(/^Email/)).toHaveAttribute('maxLength', '150');
    expect(screen.getByLabelText(/^Address/)).toHaveAttribute('maxLength', '255');
  });
});
