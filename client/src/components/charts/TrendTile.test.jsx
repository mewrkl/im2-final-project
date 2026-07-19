import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import TrendTile from './TrendTile.jsx';

describe('TrendTile', () => {
  it('renders label, tabular total, sub-label, and the chart slot', () => {
    render(
      <TrendTile label="New rentals — last 30 days" total={12} subLabel="started">
        <div data-testid="chart" />
      </TrendTile>
    );
    expect(screen.getByText('New rentals — last 30 days')).toBeInTheDocument();
    expect(screen.getByText('12')).toHaveClass('tabular-nums');
    expect(screen.getByText('started')).toBeInTheDocument();
    expect(screen.getByTestId('chart')).toBeInTheDocument();
  });

  it('omits the sub-label span when none is given', () => {
    const { container } = render(
      <TrendTile label="Trend" total={0}>
        <div />
      </TrendTile>
    );
    expect(container.querySelectorAll('p')[1].querySelector('span')).toBeNull();
  });
});
