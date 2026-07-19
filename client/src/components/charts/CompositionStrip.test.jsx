import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import CompositionStrip from './CompositionStrip.jsx';

const COLORS = { Available: '#0ca30c', 'Rented Out': '#2a78d6', Retired: '#898781' };
const DATA = [
  { name: 'Available', value: 6 },
  { name: 'Rented Out', value: 2 },
  { name: 'Retired', value: 0 },
];

describe('CompositionStrip', () => {
  it('paints proportional segments only for nonzero values', () => {
    const { container } = render(<CompositionStrip data={DATA} colors={COLORS} />);
    const segments = container.querySelectorAll('[title]');
    expect(segments).toHaveLength(2);
    expect(segments[0].style.width).toBe('75%'); // 6 of 8
    expect(segments[0]).toHaveAttribute('title', 'Available: 6');
  });

  it('excludes zero-count entries from the legend too — the stat cards keep the vocabulary', () => {
    render(<CompositionStrip data={DATA} colors={COLORS} />);
    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(screen.queryByText('Retired')).not.toBeInTheDocument();
  });

  it('an all-zero dataset renders the empty line, not an empty strip', () => {
    render(
      <CompositionStrip
        data={DATA.map((row) => ({ ...row, value: 0 }))}
        colors={COLORS}
        emptyMessage="No inventory yet."
      />
    );
    expect(screen.getByText('No inventory yet.')).toBeInTheDocument();
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
  });
});
