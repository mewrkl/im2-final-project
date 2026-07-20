# ADR-0034: Reports consolidated to four questions, and revenue gained a period

- **Status:** Accepted
- **Date:** 2026-07-20
- **Related:** ADR-0010 (report query exposure — the canonical-twin rule this
  decision works around rather than breaks), ADR-0026 (maintenance cost is not
  computed), ADR-0006 (no JS date arithmetic), ADR-0009 (lazy overdue flip)

## Context

The Reports page shipped six tabs, one endpoint each. Reviewed against the six
list pages, three did not earn a tab.

**Two of them were one question cut in half.** `utilizationPerUnit` and
`maintenanceCostPerUnit` are the same query shape — same
`Inventory ⋈ Equipment_Categories` base, same dates-in-the-ON-clause trick to
preserve zero-activity units, same COUNT+SUM output. Four of the nine db
functions were that one pattern typed twice. And an owner asking the question
those numbers exist to answer — *should I keep this body or sell it?* — had to
open two tabs and match serial numbers by eye. The consolidated table answers
it on one row: the seed data has a tripod that earned ₱750 and cost ₱950 to
repair, which was not visible anywhere before.

**One was a rollup of another tab's rows.** `penaltyRollup` grouped
`Late_Penalties` by status and resolution method — a strict aggregate of rows
`penaltyDetail` had already returned in the same request. A second round trip
for data the caller was holding.

**One was a six-row `GROUP BY`.** `depositSummary` is bounded by the deposit
status enum and can never grow. Not a tab; a section.

The counter-pressure is that a defence panel may reward breadth. The owner
confirmed the panel rewards each report answering a real question over the
count of reports, which is what made consolidation available.

Separately, revenue was fixed at one day per bucket, which is the wrong grain
for "is business trending up?" over a quarter.

## Decision

Six tabs become four: **Rental History**, **Equipment Performance**
(utilization + maintenance cost), **Recovery** (deposits + penalties), and
**Revenue** (now with a day/week/month/year selector).

**No number is deleted.** Every metric that existed still appears. What went
away is one SQL round trip, two tabs of navigation, and the eye-matching.

**The merge happens in the service layer, not in SQL.** ADR-0010 makes each
`db/reports.js` function a hand-re-encoded twin of a canonical grader
artifact. A three-way joined query would break that discipline and risk row
fan-out across two fact tables. So every db function survives untouched and
`equipmentPerformance` joins their results in JavaScript, **keyed on
`inventory_id`, never zipped by index** — the two sources carry different
`ORDER BY`s, so a positional zip pairs one unit's revenue with another unit's
repair bill and produces a table that is plausible and wrong on every row.

**The penalty detail table stays.** It looks like a duplicate of the Penalties
list page — near-identical columns — but that page has no date filter and no
CSV/print. Same columns, different capability. Only the redundant *rollup
query* was cut; the client re-derives it from the detail rows.

**Both merged tabs disclose their date basis in the UI.** This is the cost of
merging and is not optional. Equipment Performance windows revenue on
`Rentals.rental_date` and upkeep on `Maintenance_Logs.completed_at`; Recovery
windows deposits on `rental_date` and penalties on `assessed_at`. One date
picker now spans two clocks on each tab, so column headers name their basis
(`Revenue (rented in range)`), each Recovery section carries a subhead, and
the print masthead's scope line states it for readers holding only paper.

**Revenue buckets return a start-of-period `YYYY-MM-DD`, never a label.** One
column type across all four granularities means one sort, one date formatter,
one zero-fill walk. Weeks start Monday (ISO, via `WEEKDAY()`).
**[Assumption]** Monday-start matches how the shop reads a week; it is a
one-token change if not.

**Granularity selects a SQL fragment from a frozen lookup.** A `?` placeholder
binds a value, not an expression, so the period cannot be parameterized —
which makes an unvalidated granularity a query-fragment injection. The service
validates against `REVENUE_GRANULARITIES`, exported from the same module that
holds the lookup so the whitelist cannot drift from what it guards. Absent
means `day`; explicitly wrong means 400.

## Consequences

Each remaining tab answers one question, which is a defensible line to hold in
a panel. The net column surfaces loss-making units that were previously
invisible without cross-referencing.

**Net is a keep-or-sell signal, not per-rental profit,** because of the
two-clock caveat above. Showing it anyway is deliberate: hiding it only forces
the owner to do the same flawed arithmetic mentally, without the disclosure.
Per ADR-0026 this is a display-level subtraction of two stored sums, never a
derived cost, and is written back nowhere.

**Old bookmarks break silently without help.** An unknown `?tab=` key falls
through to the first tab, which renders perfectly while answering a different
question than the link was saved for. A legacy alias map (`utilization`,
`maintenance` → `equipment`; `deposits`, `penalties` → `recovery`) absorbs
them. The Dashboard's `?tab=revenue` deep link is unaffected and still
defaults to day.

**The zero-fill had to learn to snap backwards.** A range starting Jan 15 at
month granularity gets back a bucket stamped Jan 1 — correctly bounded by the
query's WHERE, but outside the requested range. A cursor starting at Jan 15
generates no Jan 1 slot, so that bucket's revenue vanishes from the chart with
no gap and no error. This is money missing from a picture that looks complete,
and is covered by a test verified to fail when the snap is removed.

**The chart's print fallback had to grow a column per series.** The chart is
`print:hidden` and that table is its only printed record; a one-column
fallback behind a two-series chart prints a report silently missing every
upkeep figure.

The rollup's ordering is now pinned in client constants
(`PENALTY_STATUS_ORDER`). MySQL sorts an ENUM by declaration order, not
alphabetically — the two coincide for today's values, which is exactly why it
is pinned rather than left to `localeCompare`: adding `Disputed` would
silently reorder every printed report against its SQL-era predecessor.

`/reports/revenue-by-day` is renamed `/reports/revenue`; "by-day" is true at
only one of four settings, and a misleading endpoint name outlives the churn
of renaming it. `docs/adr/0010` and `docs/architecture/structure.md` still
describe six reports and reference a `db/queries/*.sql` directory that does
not exist in this repo; `demo.md`, the PRD register, and the defence quiz
still name the old tabs. All are known-stale and out of scope here.

Rejected: **deleting Deposit Summary outright** — its `uncovered_amount` and
`still_outstanding_amount` aggregates exist nowhere else, so the rows would
have become unreachable rather than relocated. **Dropping the penalty detail
table** — the list page's lack of a date filter and export makes the overlap
cosmetic, not real. **Keeping six tabs and only deduplicating the SQL** —
cheaper and safer, but it leaves the eye-matching in place, which was the
actual complaint.

## Generalizes to

**Merge reports that share a decision, not reports that share a query shape.**
Two views built from near-identical SQL are a refactoring opportunity; two
views a user must hold side by side to answer one question are a design
defect, and only the second justifies changing what the user sees. The test is
whether anyone reads them together, not whether the code looks alike.

Does NOT hold when the two views are read by different roles at different
times, where one screen serves neither — nor when merging would force a
shared filter that means different things to each half. That second case is
survivable only if the difference is stated in the UI, as it is here; where it
cannot be stated honestly, keep them apart.
