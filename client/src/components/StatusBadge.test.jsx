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

  // The statusTones unification deliberately recolored five values so
  // badges and charts agree everywhere (approved with the polish plan) —
  // pin each so a future tone-map edit can't silently drift them back.
  it.each([
    ['Rented Out', 'text-blue-700'], // ordinary operation, was amber
    ['Scheduled', 'text-blue-700'], // queued, was amber
    ['Partial Refund', 'text-blue-700'], // settled outcome, was amber
    ['Under Maintenance', 'text-amber-700'], // open work, was gray
    ['Retired', 'text-gray-600'], // terminal not a failure, was red
  ])('renders the unified tone for %s', (value, expectedClass) => {
    render(<StatusBadge value={value} />);
    expect(screen.getByText(value)).toHaveClass(expectedClass);
  });
});
