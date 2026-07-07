import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import Table from './Table.jsx';

const columns = [
  { key: 'name', header: 'Name' },
  { key: 'total', header: 'Total', render: (row) => `$${row.total}` },
];

describe('Table', () => {
  it('renders headers and rows, using render functions when provided', () => {
    const rows = [
      { id: 1, name: 'Camera', total: 100 },
      { id: 2, name: 'Lens', total: 50 },
    ];

    render(<Table columns={columns} rows={rows} rowKey="id" />);

    expect(screen.getByText('Name')).toBeInTheDocument();
    expect(screen.getByText('Total')).toBeInTheDocument();
    expect(screen.getByText('Camera')).toBeInTheDocument();
    expect(screen.getByText('$100')).toBeInTheDocument();
    expect(screen.getByText('$50')).toBeInTheDocument();
  });

  it('shows the empty message when there are no rows', () => {
    render(<Table columns={columns} rows={[]} rowKey="id" emptyMessage="No equipment yet." />);
    expect(screen.getByText('No equipment yet.')).toBeInTheDocument();
  });
});
