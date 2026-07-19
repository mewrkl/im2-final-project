import { render, screen, within } from '@testing-library/react';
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

  describe('collapsible mode', () => {
    it('is closed by default: a heading-wrapped toggle button, no table, and a summary line', () => {
      const { container } = render(
        <TableSection
          collapsible
          title="Active"
          tone="good"
          summary="Out with customers right now"
          count={3}
          columns={COLUMNS}
          rows={ROWS}
          rowKey="id"
        />,
      );

      const toggle = screen.getByRole('button', { name: /Active/ });
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      // The heading role survives the disclosure pattern (h2 > button).
      expect(screen.getByRole('heading', { name: /Active/ })).toBeInTheDocument();
      expect(screen.getByText('Out with customers right now')).toBeInTheDocument();
      expect(screen.queryByText('Ana Reyes')).not.toBeInTheDocument();
      expect(container.querySelector('table')).not.toBeInTheDocument();
    });

    it('defaultOpen renders expanded on mount', () => {
      render(
        <TableSection collapsible defaultOpen title="Active" columns={COLUMNS} rows={ROWS} rowKey="id" />,
      );

      expect(screen.getByRole('button', { name: /Active/ })).toHaveAttribute('aria-expanded', 'true');
      expect(screen.getByText('Ana Reyes')).toBeInTheDocument();
    });

    it('clicking the toggle opens the section and flips aria-expanded', async () => {
      const user = userEvent.setup();
      render(<TableSection collapsible title="Active" columns={COLUMNS} rows={ROWS} rowKey="id" />);

      const toggle = screen.getByRole('button', { name: /Active/ });
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      expect(screen.queryByText('Ana Reyes')).not.toBeInTheDocument();

      await user.click(toggle);

      expect(toggle).toHaveAttribute('aria-expanded', 'true');
      expect(screen.getByText('Ana Reyes')).toBeInTheDocument();

      await user.click(toggle);

      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      expect(screen.queryByText('Ana Reyes')).not.toBeInTheDocument();
    });

    it('the bar\'s aria-controls id matches the id on the revealed body', async () => {
      const user = userEvent.setup();
      const { container } = render(
        <TableSection collapsible title="Active" columns={COLUMNS} rows={ROWS} rowKey="id" />,
      );

      const toggle = screen.getByRole('button', { name: /Active/ });
      const controlsId = toggle.getAttribute('aria-controls');
      expect(controlsId).toBeTruthy();
      expect(container.querySelector(`#${controlsId}`)).not.toBeInTheDocument();

      await user.click(toggle);

      expect(container.querySelector(`#${controlsId}`)).toBeInTheDocument();
      expect(within(container.querySelector(`#${controlsId}`)).getByText('Ana Reyes')).toBeInTheDocument();
    });

    it('"View all" only renders once open, and is a sibling of the toggle button, not nested inside it', async () => {
      const user = userEvent.setup();
      const onViewAll = vi.fn();
      render(
        <TableSection collapsible title="Active" onViewAll={onViewAll} columns={COLUMNS} rows={ROWS} rowKey="id" />,
      );

      expect(screen.queryByRole('button', { name: 'View all →' })).not.toBeInTheDocument();

      const toggle = screen.getByRole('button', { name: /Active/ });
      await user.click(toggle);

      const viewAll = screen.getByRole('button', { name: 'View all →' });
      expect(toggle).not.toContainElement(viewAll);

      await user.click(viewAll);
      expect(onViewAll).toHaveBeenCalledTimes(1);
    });

    it('the tone dot uses the given tone, not one derived from the title', () => {
      render(
        <TableSection collapsible title="Completed" tone="closed" columns={COLUMNS} rows={ROWS} rowKey="id" />,
      );

      const toggle = screen.getByRole('button', { name: /Completed/ });
      const dot = toggle.querySelector('span[aria-hidden="true"]');
      expect(dot.className).toContain('bg-gray-400');
    });

    // A closed section renders no rows — but a section whose fetch FAILED has
    // to say so on the landing. Hiding the banner until someone happens to
    // open that one section is a silent failure: the bar would look exactly
    // like a section that legitimately has nothing in it.
    it('surfaces a fetch failure while still collapsed, and suppresses the misleading count', () => {
      render(
        <TableSection collapsible title="Active" count={0} error="Could not load." columns={COLUMNS} rows={ROWS} rowKey="id" />,
      );

      // Closed: no rows...
      expect(screen.queryByText('Ana Reyes')).not.toBeInTheDocument();
      // ...but the failure is visible without any interaction.
      expect(screen.getByRole('alert')).toHaveTextContent('Could not load.');
      // The count badge is withheld: a failed fetch's total is still the
      // hook's initial 0, and "Active 0" would read as a fact about the
      // business rather than as data that never arrived.
      expect(screen.queryByText('0')).not.toBeInTheDocument();
    });

    it('shows the count badge once the section has loaded without error', () => {
      render(<TableSection collapsible title="Active" count={0} columns={COLUMNS} rows={[]} rowKey="id" />);

      // Same zero, no error: now it IS a fact about the business, so it shows.
      expect(screen.getByText('0')).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('keeps rows out of the DOM until the section is opened', async () => {
      const user = userEvent.setup();
      render(<TableSection collapsible title="Active" columns={COLUMNS} rows={ROWS} rowKey="id" />);

      expect(screen.queryByText('Ana Reyes')).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /Active/ }));

      expect(screen.getByText('Ana Reyes')).toBeInTheDocument();
    });

    it('non-collapsible sections are unaffected: no toggle button, always expanded', () => {
      const { container } = render(
        <TableSection title="Active" count={3} columns={COLUMNS} rows={ROWS} rowKey="id" />,
      );

      expect(container.querySelector('[aria-expanded]')).not.toBeInTheDocument();
      expect(screen.getByText('Ana Reyes')).toBeInTheDocument();
    });
  });
});
