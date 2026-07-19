import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect } from 'vitest';
import ListSummary from './ListSummary.jsx';

function renderSummary(props) {
  return render(
    <MemoryRouter>
      <ListSummary {...props} />
    </MemoryRouter>,
  );
}

const CARDS = [
  { key: 'pending', label: 'Pending', count: 1, secondary: '₱300.00 pending', tone: 'alert', to: '/penalties?status=Pending' },
  { key: 'resolved', label: 'Resolved', count: 3, to: '/penalties?status=Resolved' },
  { key: 'waived', label: 'Waived', count: 0, tone: 'muted', to: '/penalties?status=Waived' },
];

describe('ListSummary', () => {
  it('renders one card per config entry, in order, linking to the filtered views', () => {
    renderSummary({ cards: CARDS });
    const links = screen.getAllByRole('link');
    expect(links).toHaveLength(3);
    expect(links[0]).toHaveAttribute('href', '/penalties?status=Pending');
    expect(links[2]).toHaveAttribute('href', '/penalties?status=Waived');
    expect(screen.getByText('₱300.00 pending')).toBeInTheDocument();
  });

  it('still renders a zero-count card (muted), not an empty state', () => {
    renderSummary({ cards: CARDS });
    expect(screen.getByText('Waived')).toBeInTheDocument();
    expect(screen.getByText('0')).toHaveClass('text-gray-400');
  });

  it('loading renders skeleton cards and chart wells instead of content — no spinner', () => {
    const { container } = renderSummary({ loading: true, cards: CARDS, skeletonCount: 3, chartSlots: 1 });
    expect(screen.queryByText('Pending')).not.toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    // 3 skeleton cards + 1 chart well, all aria-hidden pulse blocks.
    expect(container.querySelectorAll('[aria-hidden="true"]')).toHaveLength(4);
  });

  it('chartSlots={0} renders no chart well while loading', () => {
    const { container } = renderSummary({ loading: true, skeletonCount: 2, chartSlots: 0 });
    expect(container.querySelectorAll('[aria-hidden="true"]')).toHaveLength(2);
  });

  it('an error renders the alert banner and no cards', () => {
    renderSummary({ error: 'Could not load the summary. Please try again.', cards: CARDS });
    expect(screen.getByRole('alert')).toHaveTextContent('Could not load the summary. Please try again.');
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('renders the charts node below the card grid', () => {
    renderSummary({ cards: CARDS, charts: <div data-testid="chart-area" /> });
    expect(screen.getByTestId('chart-area')).toBeInTheDocument();
  });
});
