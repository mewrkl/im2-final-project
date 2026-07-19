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
    renderCard({ label: 'Waived', count: 0, tone: 'muted', to: '/penalties?status=Waived' });
    expect(screen.getByText('0')).toHaveClass('text-gray-400');
    expect(screen.getByRole('link')).toHaveAttribute('href', '/penalties?status=Waived');
  });

  it('the skeleton renders no text and is hidden from assistive tech', () => {
    const { container } = renderCard({ label: 'Active', count: 8, loading: true });
    expect(screen.queryByText('Active')).not.toBeInTheDocument();
    expect(container.querySelector('[aria-hidden="true"]')).toBeInTheDocument();
  });

  it('reserves the secondary line even when absent, so cards keep one height', () => {
    const { container } = renderCard({ label: 'Completed', count: 18, to: '/rentals?settlement=completed' });
    // Label, count, and the reserved bottom line always render (spans
    // inside the link, label first / reserved line last).
    const lines = container.querySelector('a > span').children;
    expect(lines).toHaveLength(3);
    expect(lines[0]).toHaveTextContent('Completed');
    expect(lines[2]).toHaveTextContent('');
  });

  // The statusTones accent: an 8px dot before the label; only `urgent`
  // tints the number itself (restraint rule lives in the tone map).
  it('an accent renders the tone dot without touching a non-urgent count', () => {
    renderCard({ label: 'Active', count: 8, accent: 'good', to: '/rentals?status=Active' });
    const label = screen.getByText('Active');
    expect(label.querySelector('[aria-hidden="true"]')).toHaveClass('bg-[#0ca30c]');
    expect(screen.getByText('8')).toHaveClass('text-gray-900');
  });

  it('an urgent accent tints the count red', () => {
    renderCard({ label: 'Overdue', count: 3, accent: 'urgent', to: '/rentals?status=Overdue' });
    expect(screen.getByText('3')).toHaveClass('text-red-600');
  });

  it('muted overrides the accent: gray dot, gray count', () => {
    renderCard({ label: 'Forfeited', count: 0, tone: 'muted', accent: 'urgent', to: '/deposits?status=Forfeited' });
    expect(screen.getByText('Forfeited').querySelector('[aria-hidden="true"]')).toHaveClass('bg-gray-300');
    expect(screen.getByText('0')).toHaveClass('text-gray-400');
  });

  it('size="hero" renders the larger count', () => {
    renderCard({ label: 'Total customers', count: 20, size: 'hero' });
    expect(screen.getByText('20')).toHaveClass('text-4xl');
  });
});
