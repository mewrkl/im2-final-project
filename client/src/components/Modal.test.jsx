import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi } from 'vitest';
import Modal from './Modal.jsx';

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
});
