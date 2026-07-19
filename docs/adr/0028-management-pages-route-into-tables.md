# 0028: Management pages are compact overviews that route into tables

- Status: Accepted
- Date: 2026-07-19
- Amends: 0021 (its rollup-landing core stands; its chart allowance and
  "All is a summary, never a table" naming are reversed)

## Context

ADR-0021 made every list page land on a summary, and the pages then grew
dashboard traits: trend charts, donuts restating card values, hero tiles,
and viewport-fill layouts. The owner ruled a course correction: management
pages are NOT dashboards — the Dashboard keeps charts and the bento
treatment; management pages orient and route. Rentals converts first and
sets the pattern.

## Options considered

- **Compact overview + explicit table tabs (chosen):** the default tab is
  "Overview" (equal stat cards + a quick-actions block); "All <Records>"
  and the status tabs (with live counts) always show the pre-filtered,
  paginated table. A chart survives only if it shows what cards cannot AND
  changes what staff do today.
- **Keep the chart-bearing summaries:** already built and polished; trends
  visible without leaving the page.
- **Drop summaries entirely, land on the table:** simplest model, but
  re-creates the data-dump landing 0021 removed.

## Decision

Tabs become [ Overview ] [ All <Records> ] [ <status tabs with counts> ].
Overview is the default: stat cards (each a real link wearing a visible
"View →") plus quick actions (view-all, the most useful filtered views,
the page's create action). "All" never again shows a chart instead of
records. Charts that restate card values are deleted with their section
headers — on Rentals, the 30-day intake trend and its `started_30d`
feed. Filter state stays in the URL (`?view=all` joins `?status=` /
`?settlement=` / `?search=`); tab counts read the same summary payload as
the cards, which reuses the tables' own count queries. No viewport-fill
on management pages: short and all-signal is correct.

## Consequences

Landing stays glanceable, and every number on screen is now a route to
the rows behind it; count consistency is structural (one predicate
source). **Given up:** on-page trend context (staff must open
Dashboard/Reports to see shape-over-time); the polished fill/bento work
on these pages is discarded; and the summary payload is now fetched in
every view (tab counts need it), costing one aggregate query per table
view that 0021's summary-only fetch avoided.

## Generalizes to

**Working screens route; observation screens visualize.** On a page whose
job is to act on records, numbers should be doors (filtered views), and a
chart must clear two bars: cards can't show it, and it changes today's
action. Does NOT hold for genuine monitoring surfaces (dashboards,
reports) — there, trends and composition ARE the content — or when a
page's one chart is the only place a legally/operationally required view
exists.
