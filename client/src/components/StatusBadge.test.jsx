import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import StatusBadge from './StatusBadge.jsx';

describe('StatusBadge', () => {
  it('renders green tone for Available', () => {
    render(<StatusBadge value="Available" />);
    expect(screen.getByText('Available')).toHaveClass('text-green-700');
  });

  it('renders red tone for Overdue', () => {
    render(<StatusBadge value="Overdue" />);
    expect(screen.getByText('Overdue')).toHaveClass('text-red-700');
  });

  it('renders amber tone for Held', () => {
    render(<StatusBadge value="Held" />);
    expect(screen.getByText('Held')).toHaveClass('text-amber-700');
  });

  it('renders gray tone for Cancelled', () => {
    render(<StatusBadge value="Cancelled" />);
    expect(screen.getByText('Cancelled')).toHaveClass('text-gray-600');
  });

  it('falls back to gray for an unrecognized value', () => {
    render(<StatusBadge value="Some Unknown Status" />);
    expect(screen.getByText('Some Unknown Status')).toHaveClass('text-gray-600');
  });
});
