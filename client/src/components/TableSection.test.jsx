import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi } from 'vitest';
import TableSection from './TableSection.jsx';

const COLUMNS = [{ key: 'name', header: 'Name' }];
const ROWS = [{ id: 1, name: 'Ana Reyes' }];

describe('TableSection', () => {
  it('renders a heading and a count badge', () => {
    render(<TableSection title="Active" count={3} columns={COLUMNS} rows={ROWS} rowKey="id" />);

    expect(screen.getByRole('heading', { name: 'Active' })).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.getByText('Ana Reyes')).toBeInTheDocument();
  });

  it('omits the count badge when count is not a number', () => {
    render(<TableSection title="Active" columns={COLUMNS} rows={ROWS} rowKey="id" />);
    // No badge means no other numeral rendered besides table content.
    expect(screen.queryByText('0')).not.toBeInTheDocument();
  });

  it('shows a spinner and hides the table while loading', () => {
    render(<TableSection title="Active" loading columns={COLUMNS} rows={ROWS} rowKey="id" />);

    expect(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument();
    expect(screen.queryByText('Ana Reyes')).not.toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('shows an inline error banner without hiding the section title', () => {
    render(<TableSection title="Active" error="Could not load." columns={COLUMNS} rows={ROWS} rowKey="id" />);

    expect(screen.getByRole('alert')).toHaveTextContent('Could not load.');
    expect(screen.getByRole('heading', { name: 'Active' })).toBeInTheDocument();
  });

  it('renders a "View all" button that fires onViewAll when provided', async () => {
    const user = userEvent.setup();
    const onViewAll = vi.fn();
    render(<TableSection title="Returned" onViewAll={onViewAll} columns={COLUMNS} rows={ROWS} rowKey="id" />);

    await user.click(screen.getByRole('button', { name: 'View all →' }));
    expect(onViewAll).toHaveBeenCalled();
  });

  it('omits the "View all" button when onViewAll is not provided', () => {
    render(<TableSection title="Active" columns={COLUMNS} rows={ROWS} rowKey="id" />);
    expect(screen.queryByRole('button', { name: /View all/ })).not.toBeInTheDocument();
  });

  it('renders children instead of a bare Table when provided', () => {
    render(
      <TableSection title="Custom">
        <p>Custom body content</p>
      </TableSection>,
    );
    expect(screen.getByText('Custom body content')).toBeInTheDocument();
  });

  it('uses a section-specific empty message', () => {
    render(<TableSection title="Held" columns={COLUMNS} rows={[]} rowKey="id" emptyMessage="No deposits are currently Held." />);
    expect(screen.getByText('No deposits are currently Held.')).toBeInTheDocument();
  });
});
