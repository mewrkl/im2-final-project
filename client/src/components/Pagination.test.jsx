import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi } from 'vitest';
import Pagination from './Pagination.jsx';

describe('Pagination', () => {
  it('renders nothing for an empty result set', () => {
    const { container } = render(<Pagination page={1} pageSize={20} total={0} onPageChange={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('hides Prev/Next/page-count when every row already fits on one page, but still shows the range', () => {
    render(<Pagination page={1} pageSize={20} total={20} onPageChange={vi.fn()} onPageSizeChange={vi.fn()} />);
    expect(screen.getByText('1–20 of 20')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Prev' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Next' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Page \d+ of \d+/)).not.toBeInTheDocument();
  });

  // Staff's role sections: no rows-per-page control, and their TableSection
  // heading already carries the count badge, so a lone range label would be
  // an empty bordered strip restating it.
  it('renders nothing when a single page has no rows-per-page control to offer', () => {
    const { container } = render(<Pagination page={1} pageSize={20} total={20} onPageChange={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('keeps the rows-per-page select reachable even on a single-page result, so a larger page size can be undone', () => {
    const onPageSizeChange = vi.fn();
    render(<Pagination page={1} pageSize={50} total={5} onPageChange={vi.fn()} onPageSizeChange={onPageSizeChange} />);

    const select = screen.getByRole('combobox', { name: 'Rows per page' });
    expect(select).toBeInTheDocument();
    expect(select).toHaveValue('50');
  });

  it('omits the rows-per-page select when onPageSizeChange is not provided', () => {
    render(<Pagination page={1} pageSize={20} total={45} onPageChange={vi.fn()} />);
    expect(screen.queryByRole('combobox', { name: 'Rows per page' })).not.toBeInTheDocument();
  });

  it('calls onPageSizeChange with the numeric selected value', async () => {
    const user = userEvent.setup();
    const onPageSizeChange = vi.fn();
    render(<Pagination page={1} pageSize={20} total={45} onPageChange={vi.fn()} onPageSizeChange={onPageSizeChange} />);

    await user.selectOptions(screen.getByRole('combobox', { name: 'Rows per page' }), '50');
    expect(onPageSizeChange).toHaveBeenCalledWith(50);
  });

  it('shows the range label and page count, disabling Prev on the first page', () => {
    render(<Pagination page={1} pageSize={20} total={45} onPageChange={vi.fn()} />);

    expect(screen.getByText('1–20 of 45')).toBeInTheDocument();
    expect(screen.getByText('Page 1 of 3')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Prev' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled();
  });

  it('disables Next on the last page and shows the trailing range', () => {
    render(<Pagination page={3} pageSize={20} total={45} onPageChange={vi.fn()} />);

    expect(screen.getByText('41–45 of 45')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Prev' })).toBeEnabled();
  });

  it('calls onPageChange with the next/prev page number', async () => {
    const user = userEvent.setup();
    const onPageChange = vi.fn();
    render(<Pagination page={2} pageSize={20} total={45} onPageChange={onPageChange} />);

    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(onPageChange).toHaveBeenCalledWith(3);

    await user.click(screen.getByRole('button', { name: 'Prev' }));
    expect(onPageChange).toHaveBeenCalledWith(1);
  });
});
