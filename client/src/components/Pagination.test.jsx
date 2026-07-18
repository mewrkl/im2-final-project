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
    expect(screen.queryByRole('button', { name: 'Previous page' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Next page' })).not.toBeInTheDocument();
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

  it('defaults the rows-per-page choices to the app-wide options', () => {
    render(<Pagination page={1} pageSize={20} total={45} onPageChange={vi.fn()} onPageSizeChange={vi.fn()} />);

    const select = screen.getByRole('combobox', { name: 'Rows per page' });
    expect([...select.options].map((o) => o.value)).toEqual(['10', '20', '50']);
  });

  // The rental wizard's pickers are denser and shorter-lived than a table page,
  // so they pass their own sizes instead of inheriting 10/20/50.
  it('renders a caller-supplied option list instead of the app-wide one', () => {
    render(
      <Pagination page={1} pageSize={5} total={45} onPageChange={vi.fn()} onPageSizeChange={vi.fn()} options={[5, 10, 20]} />,
    );

    const select = screen.getByRole('combobox', { name: 'Rows per page' });
    expect([...select.options].map((o) => o.value)).toEqual(['5', '10', '20']);
    expect(select).toHaveValue('5');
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
    expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Next page' })).toBeEnabled();
  });

  it('disables Next on the last page and shows the trailing range', () => {
    render(<Pagination page={3} pageSize={20} total={45} onPageChange={vi.fn()} />);

    expect(screen.getByText('41–45 of 45')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Previous page' })).toBeEnabled();
  });

  // The wizard renders its own "Next" step button beside this control, so the
  // accessible names must not collide — while the visible labels stay short
  // enough to sit either side of "Page x of y".
  it('spells the page controls out to assistive tech but keeps the short visible label', () => {
    render(<Pagination page={2} pageSize={20} total={45} onPageChange={vi.fn()} />);

    expect(screen.getByRole('button', { name: 'Previous page' })).toHaveTextContent('Prev');
    expect(screen.getByRole('button', { name: 'Next page' })).toHaveTextContent('Next');
    expect(screen.queryByRole('button', { name: 'Next' })).not.toBeInTheDocument();
  });

  it('calls onPageChange with the next/prev page number', async () => {
    const user = userEvent.setup();
    const onPageChange = vi.fn();
    render(<Pagination page={2} pageSize={20} total={45} onPageChange={onPageChange} />);

    await user.click(screen.getByRole('button', { name: 'Next page' }));
    expect(onPageChange).toHaveBeenCalledWith(3);

    await user.click(screen.getByRole('button', { name: 'Previous page' }));
    expect(onPageChange).toHaveBeenCalledWith(1);
  });
});
