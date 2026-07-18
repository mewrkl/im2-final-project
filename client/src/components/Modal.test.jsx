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

  it('renders a visible close button that calls onClose', async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(
      <Modal open onClose={onClose} title="Add Customer">
        <p>form fields</p>
      </Modal>,
    );
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('wraps Tab from the last focusable element back to the first', async () => {
    const user = userEvent.setup();
    render(
      <Modal open onClose={() => {}} title="Add Customer">
        <input aria-label="first field" />
        <input aria-label="last field" />
      </Modal>,
    );

    const closeButton = screen.getByRole('button', { name: 'Close' });
    const firstField = screen.getByLabelText('first field');
    const lastField = screen.getByLabelText('last field');

    lastField.focus();
    expect(lastField).toHaveFocus();
    await user.tab();
    expect(closeButton).toHaveFocus();

    void firstField; // first focusable is the close button, not firstField
  });

  it('defaults to the original max-w-lg panel width when no size is passed', () => {
    render(
      <Modal open onClose={() => {}} title="Add Customer">
        <p>form fields</p>
      </Modal>,
    );
    expect(screen.getByRole('dialog')).toHaveClass('max-w-lg');
  });

  it('renders a wider panel when size="lg" is passed', () => {
    render(
      <Modal open onClose={() => {}} title="Terms" size="lg">
        <p>terms content</p>
      </Modal>,
    );
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveClass('max-w-2xl');
    expect(dialog).not.toHaveClass('max-w-lg');
  });

  it('wraps Shift+Tab from the first focusable element to the last', async () => {
    const user = userEvent.setup();
    render(
      <Modal open onClose={() => {}} title="Add Customer">
        <input aria-label="first field" />
        <input aria-label="last field" />
      </Modal>,
    );

    const closeButton = screen.getByRole('button', { name: 'Close' });
    const lastField = screen.getByLabelText('last field');

    closeButton.focus();
    expect(closeButton).toHaveFocus();
    await user.tab({ shift: true });
    expect(lastField).toHaveFocus();
  });
});
