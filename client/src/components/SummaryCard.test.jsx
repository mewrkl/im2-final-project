import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect } from 'vitest';
import SummaryCard from './SummaryCard.jsx';

function renderCard(props) {
  return render(
    <MemoryRouter>
      <SummaryCard {...props} />
    </MemoryRouter>,
  );
}

describe('SummaryCard', () => {
  it('renders the label, count, and secondary line', () => {
    renderCard({ label: 'Active', count: 8, secondary: '₱45,200.00 out', to: '/rentals?status=Active' });
    expect(screen.getByText('Active')).toBeInTheDocument();
    expect(screen.getByText('8')).toBeInTheDocument();
    expect(screen.getByText('₱45,200.00 out')).toBeInTheDocument();
  });

  it('is a real link to the filtered view when `to` is given', () => {
    renderCard({ label: 'Overdue', count: 2, to: '/rentals?status=Overdue' });
    const link = screen.getByRole('link');
    expect(link).toHaveAttribute('href', '/rentals?status=Overdue');
  });

  it('renders a non-link tile when `to` is omitted', () => {
    renderCard({ label: 'Total customers', count: 20 });
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.getByText('20')).toBeInTheDocument();
  });

  it('reddens an alert-tone count', () => {
    renderCard({ label: 'Overdue', count: 3, tone: 'alert', to: '/rentals?status=Overdue' });
    expect(screen.getByText('3')).toHaveClass('text-red-600');
  });

  it('a muted zero card grays the count but stays a link', () => {
    renderCard({ label: 'Cancelled', count: 0, tone: 'muted', to: '/rentals?status=Cancelled' });
    expect(screen.getByText('0')).toHaveClass('text-gray-400');
    expect(screen.getByRole('link')).toHaveAttribute('href', '/rentals?status=Cancelled');
  });

  it('the skeleton renders no text and is hidden from assistive tech', () => {
    const { container } = renderCard({ label: 'Active', count: 8, loading: true });
    expect(screen.queryByText('Active')).not.toBeInTheDocument();
    expect(container.querySelector('[aria-hidden="true"]')).toBeInTheDocument();
  });

  it('reserves the secondary line even when absent, so cards keep one height', () => {
    const { container } = renderCard({ label: 'Completed', count: 18, to: '/rentals?settlement=completed' });
    // Three <p> lines always render: label, count, and the reserved line.
    expect(container.querySelectorAll('p')).toHaveLength(3);
  });
});
