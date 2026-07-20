import { useId, useState } from 'react';
import Table from './Table.jsx';
import Spinner from './Spinner.jsx';
import { ChevronRightIcon } from './icons.jsx';
import { TONES, toneOf } from '../lib/statusTones.js';

/**
 * One titled, self-contained block in a stacked status/role-grouped page
 * (Workstream D — Rentals/Inventory/Deposits/Penalties/Maintenance/Staff).
 * Wraps the shared `Table` with a heading, a count badge, and an optional
 * right-aligned "View all →" affordance (terminal/unbounded sections use
 * this to switch the page's top filter to their own status, per the
 * preview->drill model). Each section owns its own loading/error/empty
 * state so one slow or failed section never blocks its siblings.
 *
 * `count` is the section's own total (not the page grand total) — omit it
 * to hide the badge (e.g. while still loading).
 *
 * `caption` (optional): a muted line under the title, for a section whose
 * name alone doesn't say what it merges (e.g. Needs-attention's "Overdue
 * returns, pending penalties, and unpaid balances"). Omit and no caption
 * renders, as before.
 *
 * `action` (optional): a node for the top-right header slot — the same
 * position "View all →" occupies. Given, it takes that slot INSTEAD of the
 * view-all button (a section shows one or the other, never both). Dashboard's
 * Needs-attention uses it for the per-class breakdown links, which lead into
 * the Rentals filters the way View-all leads into a single table. Standard
 * (non-collapsible) layout only.
 *
 * `fill` (optional): the list pages' viewport-fill mode — the section
 * stretches (lg:flex-1) inside a min-h-full page column so the table card
 * runs to the bottom of the screen and pagination pins at its foot,
 * instead of a short table floating over a dead zone. Callers pass
 * `flex-1` down their children wrapper and the Table itself. Dashboard's
 * fixed grid cells and Staff's stacked sections omit it.
 *
 * `collapsible` (optional): the list pages' grouped "All" mode. A stack of
 * four-to-seven full tables is a wall of rows nobody reads, so each section
 * closes down to ONE bar carrying the facts worth scanning — tone dot,
 * name, count, and a one-line caption — and opens to its preview table on
 * click. Closed is the default (`defaultOpen` overrides per section): the
 * landing reads as a short index of the page, and the operator opens only
 * the queue they came for. `tone` picks the dot's color through the shared
 * statusTones map, defaulting to the one `title` itself maps to, so a
 * section and its rows' badges can't disagree. `summary` replaces the
 * caption on the closed bar when a section wants a different one-liner
 * there than under an open heading.
 *
 * `titleWidthClass` / `labelWidthClass` (optional, collapsible only): fixed
 * Tailwind width classes for the title slot and the title+count group. A
 * page whose sibling sections have differently-sized titles ("Active" vs
 * "Inactive") passes these so the count badge and the caption line up in a
 * clean column down the stack instead of jittering with each title's length.
 * Size `titleWidthClass` to the longest title on that page. Both default to
 * empty (natural width, no alignment column).
 *
 * The toggle and "View all →" are SIBLINGS, never nested — a button inside
 * a button is invalid HTML and swallows the inner click in some browsers.
 */
export default function TableSection({
  title,
  count,
  caption,
  action,
  onViewAll,
  viewAllLabel = 'View all →',
  loading,
  error,
  children,
  fill = false,
  collapsible = false,
  defaultOpen = false,
  tone,
  summary,
  titleWidthClass = '',
  labelWidthClass = '',
  ...tableProps
}) {
  const [open, setOpen] = useState(defaultOpen);
  const bodyId = useId();
  // A non-collapsible section is always "open" — the flag only gates the
  // toggle affordance, never the content of the classic layout.
  const expanded = !collapsible || open;
  const dot = TONES[tone ?? toneOf(title)].dot;

  // Suppressed while `error` is set: a failed section's total is still the
  // hook's initial 0, and "Active 0" next to a red banner reads as a fact
  // about the business rather than a fetch that never landed.
  const countBadge = typeof count === 'number' && !error && (
    <span className="inline-flex min-w-[1.5rem] items-center justify-center rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium tabular-nums text-gray-600 ring-1 ring-inset ring-gray-500/15">
      {count}
    </span>
  );

  const viewAllButton = onViewAll && (
    <button
      type="button"
      onClick={onViewAll}
      className="shrink-0 text-sm font-medium text-accent-600 hover:text-accent-700"
    >
      {viewAllLabel}
    </button>
  );

  // Deliberately OUTSIDE `body`: a collapsed section renders no body, and a
  // section whose fetch failed must still say so on the landing. Hiding it
  // until someone happens to open that one section is exactly the silent
  // failure the error banner exists to prevent.
  const errorBanner = error && (
    <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
      {error}
    </div>
  );

  const body = (
    <>
      {loading ? (
        // In fill mode the spinner well holds the same stretched frame the
        // table will occupy, so the load → data swap doesn't jump.
        <div className={`flex justify-center rounded-lg border border-gray-200 bg-white py-8 shadow-card ${fill ? 'lg:flex-1 lg:items-center' : ''}`}>
          <Spinner size="md" />
        </div>
      ) : (
        children ?? <Table {...tableProps} />
      )}
    </>
  );

  if (collapsible) {
    return (
      <section className="flex flex-col gap-2">
        {/* One bar, two controls: the toggle owns the whole left side so the
            hit target is the row, and "View all →" sits outside it. */}
        <div className="flex items-center gap-3 rounded-lg border border-gray-200 bg-white px-4 py-3 shadow-card transition-colors hover:border-gray-300">
          {/* h2 > button is the standard disclosure pattern: the section keeps
              its heading role in the document outline (and in tests) while the
              button carries the expanded/controls state. */}
          <h2 className="min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setOpen((v) => !v)}
              aria-expanded={open}
              aria-controls={bodyId}
              className="flex w-full items-center gap-2.5 text-left"
            >
              <ChevronRightIcon
                className={`h-4 w-4 shrink-0 text-gray-400 transition-transform duration-150 ${open ? 'rotate-90' : ''}`}
              />
              <span className={`h-2 w-2 shrink-0 rounded-full ${dot}`} aria-hidden="true" />
              {/* Title + count share one flex group. Given a fixed
                  `labelWidthClass`, the whole group is width-locked so the
                  caption starts at the SAME x down a stack of sibling
                  sections; given a fixed `titleWidthClass`, the count badge
                  also lands at the same x regardless of how long each title
                  is (e.g. "Active" vs "Inactive"). Both default to empty, in
                  which case the group is natural-width and the layout is
                  identical to a plain gap-2.5 row. */}
              <span className={`flex items-center gap-2.5 ${labelWidthClass ? `shrink-0 ${labelWidthClass}` : ''}`}>
                <span className={`text-sm font-semibold text-gray-900 ${titleWidthClass ? `shrink-0 truncate ${titleWidthClass}` : ''}`}>
                  {title}
                </span>
                {countBadge}
              </span>
              {(summary ?? caption) && (
                // Hidden on the narrowest screens: the name and count are the
                // load-bearing parts, and a wrapped caption would turn a tidy
                // index into three-line rows.
                <span className="hidden truncate text-xs text-gray-500 sm:inline">{summary ?? caption}</span>
              )}
            </button>
          </h2>
          {open && viewAllButton}
        </div>

        {errorBanner}

        {expanded && (
          <div id={bodyId} className="flex flex-col gap-2">
            {body}
          </div>
        )}
      </section>
    );
  }

  return (
    <section className={`flex flex-col gap-2 ${fill ? 'lg:flex-1' : ''}`}>
      <div className="flex items-center justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold text-gray-900">{title}</h2>
            {countBadge}
          </div>
          {caption && <p className="text-xs text-gray-500">{caption}</p>}
        </div>
        {action ?? viewAllButton}
      </div>

      {errorBanner}
      {body}
    </section>
  );
}
