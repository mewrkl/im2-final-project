import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import StatusDonut from './StatusDonut.jsx';
import { STATUS_CHART_COLORS } from '../../lib/chartColors.js';

// jsdom gives ResponsiveContainer no dimensions, so the SVG itself never
// draws — these tests cover the parts that render as plain DOM (the
// center total and the no-data line), same convention as Dashboard's
// chart tests.

const DATA = [
  { name: 'Pending', value: 1 },
  { name: 'Resolved', value: 3 },
  { name: 'Waived', value: 0 },
];

describe('StatusDonut', () => {
  it('renders the center total with the sub label', () => {
    render(<StatusDonut data={DATA} colors={STATUS_CHART_COLORS} centerSubLabel="penalties" />);
    expect(screen.getByText('4')).toBeInTheDocument();
    expect(screen.getByText('penalties')).toBeInTheDocument();
  });

  it('formats the center total through formatValue', () => {
    render(
      <StatusDonut
        data={[{ name: 'Held', value: 500 }, { name: 'Forfeited', value: 250 }]}
        colors={STATUS_CHART_COLORS}
        formatValue={(v) => `₱${v}`}
      />,
    );
    expect(screen.getByText('₱750')).toBeInTheDocument();
  });

  it('says so plainly when every value is zero, rather than a blank well', () => {
    render(
      <StatusDonut
        data={DATA.map((row) => ({ ...row, value: 0 }))}
        colors={STATUS_CHART_COLORS}
        emptyMessage="No penalties yet."
      />,
    );
    expect(screen.getByText('No penalties yet.')).toBeInTheDocument();
  });
});
