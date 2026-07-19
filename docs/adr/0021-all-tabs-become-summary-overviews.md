# 0021: List pages land on a summary overview, not an "All" table

- Status: Accepted
- Date: 2026-07-19

## Context

Every list page (Rentals, Deposits, Customers, Inventory, Penalties,
Maintenance) opened on an "All" state that rendered grouped preview tables —
effectively a full data dump on entry. The instructor required the opposite
shape: landing should orient, not enumerate. Filter state already round-
tripped through the URL, but was seeded into component state once on mount,
so the browser's Back button changed the URL without changing the view.

## Options considered

- **Summary overview (chosen):** "All" renders one stat card per status
  (count + one secondary figure) plus 1–2 glanceable charts; the full table
  renders only after picking a status. Cards deep-link via the same query
  params the pills write.
- **Keep grouped previews:** already built, already capped per section; no
  new endpoints needed.
- **Client-side counting:** derive card counts from fetching all rows —
  no backend work, but re-downloads the table to avoid showing it.

## Decision

"All" is a summary, never a table. Each resource gets a lightweight
`GET /api/<resource>/summary` aggregate endpoint; card counts are produced
by the same WHERE builders (or the very `count()` functions) the filtered
tables use, so a card and the table it opens cannot disagree. Filter state
is *derived* from the URL (no mount-time seeding): pill/card clicks push
history entries, search keystrokes replace, so Back returns to the summary.
Any non-status facet (`?search=`, `?category=`, `?uncovered=`,
`?inventory=`) without a status drops straight to a flat results table —
scanner and dashboard deep-links keep landing on rows. Zero-count statuses
still render their card, muted but clickable. Excluded: Staff (no All tab —
fixed role sections), Reports (already a summary page), Categories (flat
lookup table).

## Consequences

Landing is glanceable and cheap (a handful of GROUP BYs instead of several
row fetches); counts are trustworthy by construction; refresh/Back/deep-link
all behave. **Given up:** the previews' at-a-glance *rows* — seeing actual
recent records on landing now costs one click; six pages carry a second
view-state branch to maintain; and each summary adds one endpoint per
resource (schema-less client counting would have needed none). The donut
charts on Inventory/Deposits repeat card numbers in another form — accepted
as orientation, not information.

## Generalizes to

**Entry-point aggregation: land on the rollup, click into the rows.** When
a collection page's default state is "everything", replace it with counts
that share the exact query predicates of the filtered views they open — one
source of truth is a property of the query layer, not of testing. Does NOT
hold when the row list *is* the work queue (an inbox whose top items demand
action on sight), or when there is only one status worth of data — a
summary of one card is ceremony.
