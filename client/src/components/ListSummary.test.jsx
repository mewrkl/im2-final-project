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

// One bento grid: cards and chart tiles interleaved in reading order,
// spans carving the rectangle. Card objects carry no `key` of their own —
// the tile's key is the key.
const TILES = [
  { key: 'pending', card: { label: 'Pending', count: 1, secondary: '₱300.00 pending', accent: 'attention', to: '/penalties?status=Pending' } },
  { key: 'trend', colSpan: 2, rowSpan: 2, content: <div data-testid="tile-chart" /> },
  { key: 'resolved', card: { label: 'Resolved', count: 3, to: '/penalties?status=Resolved' }, colSpan: 2 },
  { key: 'waived', card: { label: 'Waived', count: 0, tone: 'muted', to: '/penalties?status=Waived' } },
];

describe('ListSummary', () => {
  it('renders card and content tiles in one grid, in order, with their spans', () => {
    const { container } = renderSummary({ tiles: TILES, columns: 4 });
    expect(container.firstChild.children).toHaveLength(4);

    const links = screen.getAllByRole('link');
    expect(links).toHaveLength(3);
    expect(links[0]).toHaveAttribute('href', '/penalties?status=Pending');
    expect(screen.getByText('₱300.00 pending')).toBeInTheDocument();
    // A spanned card carries its lg span class directly.
    expect(links[1]).toHaveClass('lg:col-span-2');

    // Content tiles are full-width below lg and take their bento spans at lg.
    const chartCell = screen.getByTestId('tile-chart').parentElement;
    expect(chartCell).toHaveClass('col-span-full', 'lg:col-span-2', 'lg:row-span-2');
  });

  it('still renders a zero-count card (muted), not an empty state', () => {
    renderSummary({ tiles: TILES });
    expect(screen.getByText('Waived')).toBeInTheDocument();
    expect(screen.getByText('0')).toHaveClass('text-gray-400');
  });

  it('loading renders the static skeleton shape — spans matching the real layout, no spinner', () => {
    const { container } = renderSummary({
      loading: true,
      tiles: [],
      skeleton: [{ kind: 'card' }, { kind: 'chart', colSpan: 2, rowSpan: 2 }, { kind: 'card', colSpan: 2 }],
    });
    expect(screen.queryByText('Pending')).not.toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(container.querySelectorAll('[aria-hidden="true"]')).toHaveLength(3);
  });

  it('an error renders the alert banner and no tiles', () => {
    renderSummary({ tiles: TILES, error: 'Could not load the summary. Please try again.' });
    expect(screen.getByRole('alert')).toHaveTextContent('Could not load the summary. Please try again.');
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
