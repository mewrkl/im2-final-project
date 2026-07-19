import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import HorizontalMoneyBars from './HorizontalMoneyBars.jsx';

const COLORS = { Pending: '#fab219', Resolved: '#0ca30c', Waived: '#898781' };
const DATA = [
  { name: 'Pending', value: 300 },
  { name: 'Resolved', value: 1200 },
  { name: 'Waived', value: 0 },
];

describe('HorizontalMoneyBars', () => {
  it('renders one row per entry, in order, with the formatted value', () => {
    render(<HorizontalMoneyBars data={DATA} colors={COLORS} formatValue={(v) => `₱${v}`} />);
    const rows = screen.getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent('Pending');
    expect(rows[0]).toHaveTextContent('₱300');
    expect(rows[2]).toHaveTextContent('Waived');
    expect(rows[2]).toHaveTextContent('₱0');
  });

  it('scales bar widths against the largest value, keeping zero-value rows visible', () => {
    const { container } = render(<HorizontalMoneyBars data={DATA} colors={COLORS} />);
    const fills = container.querySelectorAll('ul span > span');
    expect(fills[0].style.width).toBe('25%'); // 300 / 1200
    expect(fills[1].style.width).toBe('100%');
    expect(fills[2].style.width).toBe('0%');
  });

  it('an all-zero dataset renders the empty line, not empty tracks', () => {
    render(
      <HorizontalMoneyBars
        data={DATA.map((row) => ({ ...row, value: 0 }))}
        colors={COLORS}
        emptyMessage="No penalties yet."
      />
    );
    expect(screen.getByText('No penalties yet.')).toBeInTheDocument();
    expect(screen.queryByRole('listitem')).not.toBeInTheDocument();
  });
});
