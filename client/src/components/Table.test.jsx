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

  it('switches to a fixed layout with a colgroup once any column declares a width', () => {
    const widthColumns = [
      { key: 'a', header: 'A', width: 9 },
      { key: 'b', header: 'B' },
      { key: 'c', header: 'C', width: 8 },
    ];
    const rows = [{ id: 1, a: 'x', b: 'y', c: 'z' }];

    const { container } = render(<Table columns={widthColumns} rows={rows} rowKey="id" />);
    const table = container.querySelector('table');

    expect(table.classList.contains('table-fixed')).toBe(true);
    expect(table.style.minWidth).toBe('27rem'); // 9 + 10 (FLEX_MIN) + 8

    const cols = container.querySelectorAll('colgroup col');
    expect(cols).toHaveLength(3);
    expect(cols[0].style.width).toBe('9rem');
    expect(cols[1].style.width).toBe('');
    expect(cols[2].style.width).toBe('8rem');
  });

  it('renders the legacy width-less layout with no colgroup', () => {
    const rows = [{ id: 1, name: 'Camera', total: 100 }];
    const { container } = render(<Table columns={columns} rows={rows} rowKey="id" />);
    const table = container.querySelector('table');

    expect(container.querySelector('colgroup')).toBeNull();
    expect(table.classList.contains('min-w-full')).toBe(true);
    expect(table.classList.contains('table-fixed')).toBe(false);
  });

  it('titles a truncated cell with the raw value, not the rendered content', () => {
    const dateColumns = [
      { key: 'd', header: 'Date', width: 9, render: () => 'Jul 15, 2026' },
      { key: 'note', header: 'Note', width: 8 },
    ];
    const rows = [{ id: 1, d: '2026-07-15', note: undefined }];

    render(<Table columns={dateColumns} rows={rows} rowKey="id" />);

    const dateCell = screen.getByText('Jul 15, 2026');
    expect(dateCell.title).toBe('2026-07-15');

    const noteCell = dateCell.closest('tr').querySelectorAll('td')[1];
    expect(noteCell.querySelector('.truncate').hasAttribute('title')).toBe(false);
  });

  it('does not wrap a non-truncating actions column in a truncate div', () => {
    const actionColumns = [
      { key: 'name', header: 'Name' },
      { key: 'actions', header: '', width: 11, truncate: false, align: 'right', render: () => <button>Edit</button> },
    ];
    const rows = [{ id: 1, name: 'Camera' }];

    render(<Table columns={actionColumns} rows={rows} rowKey="id" />);

    const button = screen.getByRole('button', { name: 'Edit' });
    const td = button.closest('td');
    expect(td.classList.contains('text-right')).toBe(true);
    expect(button.closest('.truncate')).toBeNull();
  });
});
