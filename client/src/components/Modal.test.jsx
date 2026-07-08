import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, it, expect, vi } from 'vitest';
import Modal from './Modal.jsx';

// Stand-in for pages like Customers.jsx: form state lives in the parent, so
// onClose is a fresh inline function on every render.
function StatefulParent({ onCloseSpy }) {
  const [value, setValue] = useState('');
  return (
    <Modal open onClose={() => onCloseSpy(value)} title="Add Customer">
      <input aria-label="name" value={value} onChange={(event) => setValue(event.target.value)} />
    </Modal>
  );
}

describe('Modal', () => {
  it('renders nothing when closed', () => {
    render(
      <Modal open={false} onClose={() => {}} title="Hidden">
        <p>content</p>
      </Modal>,
    );
    expect(screen.queryByText('Hidden')).not.toBeInTheDocument();
    expect(screen.queryByText('content')).not.toBeInTheDocument();
  });

  it('renders title and children when open', () => {
    render(
      <Modal open onClose={() => {}} title="Add Customer">
        <p>form fields</p>
      </Modal>,
    );
    expect(screen.getByText('Add Customer')).toBeInTheDocument();
    expect(screen.getByText('form fields')).toBeInTheDocument();
  });

  it('calls onClose on Escape key', async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(
      <Modal open onClose={onClose} title="Add Customer">
        <p>form fields</p>
      </Modal>,
    );
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('calls onClose on overlay click', async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(
      <Modal open onClose={onClose} title="Add Customer">
        <p>form fields</p>
      </Modal>,
    );
    const dialog = screen.getByRole('dialog');
    // overlay is the dialog's parent
    await user.click(dialog.parentElement);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps focus in an input across keystrokes even when onClose is a new function every render', async () => {
    const onCloseSpy = vi.fn();
    const user = userEvent.setup();
    render(<StatefulParent onCloseSpy={onCloseSpy} />);

    const input = screen.getByLabelText('name');
    await user.click(input);
    await user.type(input, 'ABCDE');

    expect(input).toHaveValue('ABCDE');
    expect(input).toHaveFocus();
  });

  it('calls the latest onClose on Escape even after its identity has changed', async () => {
    const onCloseSpy = vi.fn();
    const user = userEvent.setup();
    render(<StatefulParent onCloseSpy={onCloseSpy} />);

    const input = screen.getByLabelText('name');
    await user.click(input);
    await user.type(input, 'AB');
    await user.keyboard('{Escape}');

    expect(onCloseSpy).toHaveBeenCalledTimes(1);
    expect(onCloseSpy).toHaveBeenCalledWith('AB');
  });
});
