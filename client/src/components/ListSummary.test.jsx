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

// The bento mode: one grid, cards and chart tiles interleaved in reading
// order, spans carving the rectangle (no separate half-empty chart row).
describe('ListSummary bento mode', () => {
  // Card objects carry no `key` of their own — the tile's key is the key.
  const TILES = [
    { key: 'pending', card: { label: 'Pending', count: 1, tone: 'alert', to: '/penalties?status=Pending' } },
    { key: 'trend', colSpan: 2, rowSpan: 2, content: <div data-testid="tile-chart" /> },
    { key: 'resolved', card: { label: 'Resolved', count: 3, to: '/penalties?status=Resolved' }, colSpan: 2 },
  ];

  it('renders card and content tiles in one grid, in order, with their spans', () => {
    const { container } = renderSummary({ tiles: TILES, columns: 4 });
    expect(container.firstChild.children).toHaveLength(3);

    const links = screen.getAllByRole('link');
    expect(links).toHaveLength(2);
    expect(links[0]).toHaveAttribute('href', '/penalties?status=Pending');
    // A spanned card carries its lg span class directly.
    expect(links[1]).toHaveClass('lg:col-span-2');

    // Content tiles are full-width below lg and take their bento spans at lg.
    const chartCell = screen.getByTestId('tile-chart').parentElement;
    expect(chartCell).toHaveClass('col-span-full', 'lg:col-span-2', 'lg:row-span-2');
  });

  it('loading renders the static skeleton shape, spans matching the real layout', () => {
    const { container } = renderSummary({
      loading: true,
      tiles: [],
      skeleton: [{ kind: 'card' }, { kind: 'chart', colSpan: 2, rowSpan: 2 }, { kind: 'card' }],
    });
    expect(container.querySelectorAll('[aria-hidden="true"]')).toHaveLength(3);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('an error renders the alert banner and no tiles', () => {
    renderSummary({ tiles: TILES, error: 'Could not load the summary. Please try again.' });
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('a fill layout preset stretches the grid to the viewport, on load AND on skeleton', () => {
    const { container, rerender } = renderSummary({ tiles: TILES, columns: 4, layout: 'fill-chart-last' });
    expect(container.firstChild.className).toContain('lg:min-h-[calc(100vh-15rem)]');
    expect(container.firstChild.className).toContain('lg:grid-rows-[auto_minmax(0,1fr)]');

    rerender(
      <MemoryRouter>
        <ListSummary loading tiles={[]} columns={4} layout="fill-chart-last" skeleton={[{ kind: 'chart', colSpan: 4 }]} />
      </MemoryRouter>,
    );
    expect(container.firstChild.className).toContain('lg:grid-rows-[auto_minmax(0,1fr)]');
  });
});
