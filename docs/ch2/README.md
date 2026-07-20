# Chapter 2 rebuild — what's here and how to use it

Working folder for the Chapter 2 replacements. Nothing here is submitted as-is:
the diagrams get exported into the .docx, and the .html files get pasted into it.

Source of truth for everything below: the `im2-main` tree, branch `main`,
HEAD `87379b6` (2026-07-15).

---

## 1. Section 2.1 — Business Process prose (replaces all of 2.1)

| File | Purpose |
|---|---|
| `s21-business-process.html` | Open in a browser, Select All, Copy, paste into Word |
| `s21-notes.md` | What changed, why, and the file:line evidence for every claim |

Replaces the whole of 2.1: the intro paragraph, both figure captions, and both
figure paragraphs. The HTML has two dashed placeholder boxes marking where
`fig1`'s and `fig2`'s SVGs go — delete each box as you insert the image.

This existed because the old prose described the *old* figures. Two things it
got wrong:

- **"Two swimlanes: staff and system/database."** Both new figures have a
  black-box **Customer pool** plus a **Rental Shop pool containing two lanes**
  (Staff, System). The old sentence described neither figure.
- **"A damage assessment spawns a maintenance log and moves the unit to Under
  Maintenance"** — stated for Damaged *or Lost*. A Lost unit is **Retired at
  return**, and a Total Loss assessment is **refused** a maintenance log (409).
  As written, the old paragraph sent a lost camera to the repair bench. This is
  the same defect the proposal's Figure 2 had; it had propagated into the prose.

**One caption changed: Figure 1 is now "Rental Transaction Process", was
"Rental Checkout Process"** — matching the figure's own pool and the file name.
Figure 2's caption already matched.

Every factual claim carried over from the old prose was re-verified against the
code rather than trusted; `s21-notes.md` has the `file:line` for each. The
minimum-one-day subtotal, the snapshot daily rate, and the penalty formula all
held up and are kept.

---

## 2. BPMN diagrams (replace Figures 1 and 2)

| File | Purpose |
|---|---|
| `fig1-rental-transaction.bpmn` | Editable source — Rental Transaction Process |
| `fig1-rental-transaction.svg` | Vector export, drop into Word |
| `fig1-rental-transaction.png` | Raster preview (2x) |
| `fig2-return-deposit-resolution.bpmn` | Editable source — Return & Deposit Resolution |
| `fig2-return-deposit-resolution.svg` | Vector export, drop into Word |
| `fig2-return-deposit-resolution.png` | Raster preview (2x) |

These are **real BPMN 2.0 XML**, rebuilt from the BPMN on page 12 of the IM1
proposal (`CIS1204 FINALS.pdf`) — not from the Mermaid-style figures currently
in the .docx. The proposal's diagrams were already proper BPMN (pools, lanes,
typed tasks, gateways, message flows), so they were kept as the basis and only
reconciled against what was actually built.

**To edit:** open the `.bpmn` at <https://demo.bpmn.io> (free, in-browser, no
account) or in Camunda Modeler. Both render and re-export it. The `.svg` files
were produced by importing these exact files into bpmn-js and exporting — both
import with **zero warnings**. Passing a linter matters here: it is the
difference between a diagram that looks like BPMN and one that survives a reader
who knows the notation.

**Both figures pass bpmnlint's recommended ruleset with zero problems**
(re-verified 2026-07-16 after the Figure 1 changes below). That matters: it is
the difference between a diagram that looks like BPMN and one that survives a
reader who knows the notation. Findings were fixed rather than ignored — in the
original build, unlabelled events, tasks with implicit joins (two arrows merging
on the task instead of through a gateway), and a gateway that both joined and
forked, which is a recognised anti-pattern.

**If you edit these, re-run the linter — but not via `npx`.** On this machine
`npx bpmnlint <file>` prints nothing and exits 0 **even for a file that does not
exist**, so it looks like a pass and is really a no-op. Call the binary directly:

```
cd <render dir> && ./node_modules/.bin/bpmnlint fig2-return-deposit-resolution.bpmn
```

That version genuinely works (confirmed by feeding it a deliberately broken file
and watching it fail first). Every lint result quoted above was produced this
way — verified, not assumed.

**To place in Word:** Insert > Pictures > the `.svg`. Word keeps SVG as vector,
so it stays sharp at any size. Use the `.png` only if the SVG gives you trouble.

The `.png` files are rasterised from the `.svg` files, **not** screenshotted
from the bpmn.io canvas — the canvas draws a visible "BPMN.iO" watermark in the
corner, and that must not end up in the paper. Both exports are watermark-free
(verified). If you re-export from demo.bpmn.io yourself, use its **Download
SVG/PNG** action rather than a screenshot, for the same reason.

**Sizing.** These are wide strips — `fig1` is now **1880x590 (3.2:1)** (it was
2270x710 before the 2026-07-16 rework; dropping the transaction subprocess made
it smaller), `fig2` is 3010x650 (4.6:1). That is inherent to a
two-pool BPMN read left-to-right, and the proposal's originals have the same
shape (both sat on one portrait page at roughly this ratio). Dropped full-width
onto a portrait page the labels get small on paper. Figure 1 at 3.2:1 copes with
a portrait page reasonably well; **Figure 2 at 4.6:1 is the one that
suffers.** Two options if that bothers you: put the figures on their
own **landscape** page (Word: Layout > Breaks > Next Page, then set that
section to Landscape), or leave them portrait and rely on the fact that SVG
stays sharp under zoom in the PDF — which is how a panel will actually read
them. Landscape is the better call if the paper gets printed.

### What changed vs the proposal's BPMN

**Figure 1 — Rental Transaction. Replaced by the owner on 2026-07-16**; the
rationale for dropping the transaction is being given in person and is not
recorded here. The owner's structure, kept as-is:

- Keeps the proposal's `Registered? -> Request Customer Info -> Create Customer
  Record` branch (verified: the New Rental wizard really does create a customer
  inline), and the **QR scan** on the unit search (scan-to-add shipped).
- **The transaction subprocess is gone** — with it `Lock Selected Units
  (SELECT ... FOR UPDATE)`, `All Units Still Available?`, `Compute Subtotals and
  Sum Deposit`, `Insert Rental, Items and Deposit`, `Set Units to Rented Out`,
  the `Committed`/`Roll Back` ends and the `Rolled Back` cancel boundary. The
  figure shows the counter workflow and does not depict the database writes.
- **`Customer Active?` No reactivates the account** and carries on to the unit
  search, instead of informing the customer and declining the rental. The
  `Inform Customer Account Inactive` and `Rental Declined` nodes are gone.
- `Inform & Suggest Alternatives` and `Rental Cancelled` sit in the **System**
  lane.

### Three fixes applied to Figure 1 (2026-07-16, owner-approved)

The owner's file was hand-edited in demo.bpmn.io. These three were then applied
on their say-so; **nothing about the process changed beyond them.**

1. **`Reactivate Customer Account` is now a Staff `userTask`, was a System
   `serviceTask`.** This is the one that was a factual error rather than
   notation. **Checkout never reactivates anyone** — `rentals.service.js:140-143`
   throws 422 *"Customer is missing or inactive"*. Reactivation is real
   (`customers.js:154` `setActive`, D10) but it is a **staff** action taken
   through the Customers module. On the automatic path it read as the system
   quietly switching the account back on so the sale could go through, which
   would make deactivating a customer pointless.
2. **`Gw_MergeActive` added** — an XOR merge where `Customer Active? --[Yes]-->`
   and the reactivation path come back together. They previously both arrowed
   into `Search Availability`, which is an implicit join (bpmnlint `fake-join`).
3. **`Gw_MergeCancel` deleted.** It had one input and one output once the cancel
   boundary that fed it left with the transaction, so it merged nothing
   (bpmnlint `superfluous-gateway`). `Available? --[No]-->` now goes straight to
   `Inform & Suggest Alternatives`.

**The layout was regenerated, not hand-patched.** The owner's file had everything
at 40px gaps, leaving nowhere to put the merge gateway, so Figure 1 was rebuilt
through the same generator that produced Figure 2 — same structure, cleaner
spacing, house style consistent across both figures. The reactivation branch now
dips below the staff row so the happy path runs straight. **The owner's
pre-fix file is kept as `fig1-rental-transaction.owner-preedit.bpmn`** in case
you want to diff or revert; it is not used by anything.

The §2.1 prose matches the figure; `s21-notes.md` records the reasoning.

**Figure 2 — Return & Deposit Resolution.** The corrections here are real
defects in the proposal's version:
- **The Lost path did not exist.** The proposal only knew `Damage Detected?`
  and routed everything through `Needs Repair? -> Create Maintenance Log`. In
  the built system a unit returned **Lost is Retired at return time**, and a
  `Total Loss` assessment **refuses** to spawn a maintenance log (it returns a
  409: *"A Total Loss unit is written off, not repaired"*). As drawn, the
  proposal would send a lost camera to the repair bench. A `Total Loss?` gateway
  with a write-off branch now sits ahead of the repair decision.
- **The repair decision is real, and is a staff choice** (corrected 2026-07-16,
  after you asked). Maintenance is **optional and off by default** — it is an
  unchecked "Send unit to maintenance" checkbox on the assessment form. At
  return, Lost goes to `Retired` and **everything else, Damaged included, goes
  back to `Available`**; a Damaged unit only leaves the shelf if staff tick the
  box. So a minor scratch can be assessed and charged for while the unit keeps
  renting. Figure 2 now has a **`Send to Maintenance?`** gateway on the
  not-a-total-loss branch. My earlier pass had deleted the proposal's own
  `Needs Repair?` gateway while fixing the Lost defect above — an
  over-correction. The proposal was right that the decision exists; it was only
  wrong to route *Lost* through it.
- **The stamp task said `Good -> Available; Lost -> Retired`**, which left
  Damaged unaccounted for and invited the reader to assume it goes to the repair
  bench. It now reads `Good/Damaged -> Available; Lost -> Retired`.
- **Penalty resolution was missing.** The proposal created the penalty record
  and never closed it. Added `Resolve Penalty (deduct / separate payment /
  waive)`.
- **Settlement preconditions.** A deposit cannot be settled until the rental is
  closed out and every Damaged/Lost line carries an assessment. Drawn as a
  gateway whose No branch loops back to the assessment task.
- **"Forfeit Deposit & Flag Liability" made concrete.** This was the
  proposal's own phrase, and it anticipated the feature we later built: when
  charges outrun the deposit, the shortfall is recorded as an uncovered balance
  (Outstanding), then settled to Paid or Written Off. Because that settlement
  is a **separate trigger** — the customer comes back to pay later — it is
  drawn as its own strand rather than being dishonestly inlined into the return
  flow.

---

## 3. ERD + Table 2 (replaces Figure 3; patches Table 2)

| File | Purpose |
|---|---|
| `erd.mmd` | Mermaid source |
| `erd.svg` | Vector export, drop into Word |
| `erd.png` | Raster preview (2x) |
| `s23-erd-section.html` | **Full §2.3 replacement** — open, Select All, Copy, paste into Word |
| `s23-notes.md` | What changed, why, and the evidence for every claim |
| `s23-table2-patch.html` | Superseded fallback — the three rows only (see below) |

Generated from `db/schema.sql` directly, not from either existing figure. Every
column, real MySQL types (`VARCHAR(100)`, `DECIMAL(10,2)`), `PK` / `FK` / `UK`
markers, the constraint on each column, and crow's-foot cardinality.

**To edit:** paste `erd.mmd` into <https://mermaid.live> and export SVG/PNG.

### The schema gained a table — the ERD must be regenerated (updated 2026-07-20)

**This section previously said "no table was added — nothing to regenerate." That
is no longer true.** The 2026-07-19 batch added a graded table,
`Maintenance_Events` (append-only maintenance stage history, ADR-0025), so the
domain set is now **11 graded tables, not 10** (13 `CREATE TABLE` statements
total, incl. `Settings` and `sessions`). Several existing boxes also changed:
`Deposits.method` split into `collection_method`/`refund_method`/`balance_method`
plus their `*reference_no` columns (ADR-0020); `Maintenance_Logs` gained the
6-stage-plus-Cancelled `status` enum (ADR-0024) and split `cost` into
`estimated_cost`/`actual_cost` (ADR-0026); `Damage_Assessments` gained the void
lifecycle (ADR-0031); `Late_Penalties` gained payment/attribution/waiver columns
(ADR-0020/0030); and `Rentals.status` dropped `Reserved`/`Cancelled` (ADR-0023).

**`erd.mmd` and `s23-erd-section.html` (Table 2) were updated on 2026-07-20 to
match `schema.sql`.** `erd.svg` and `erd.png` are **stale exports of the old
diagram and MUST be regenerated** before assembly — paste the current `erd.mmd`
into <https://mermaid.live> and re-export both SVG and PNG. Do not drop the old
`erd.svg`/`erd.png` into Word: they are missing the `Maintenance_Events` table.

### §2.3 now has a full replacement (2026-07-16)

The earlier plan was for the ERD to swallow Table 2 ("List of Tables and Fields
(Basic Schema)") entirely. **You chose to keep Table 2** — it is a flat
field list and a rubric may well expect one. The ERD therefore replaces
**Figure 3 only**.

That has a consequence: Table 2 lists every field, and the three new columns
were not in it. Left alone, Table 2 would contradict the ERD sitting directly
above it. **`s23-erd-section.html` now replaces the whole of §2.3** — prose,
Figure 3 placeholder, captions, and Table 2 rebuilt to 98 rows. Its 95 unchanged
rows were extracted from the .docx and passed through untouched, then diffed
back against it (3 added, 2 corrected, 0 dropped, order preserved) and
cross-checked column-for-column against `schema.sql`, field order included.

`s23-table2-patch.html` still works if you would rather hand-patch the existing
table than replace it, but **it predates the `penalty_amount` fix below** — use
one or the other, not both.

### Word ate the multiplication sign in Table 2

Found while reading the table out of the document's XML: the
`Late_Penalties.penalty_amount` row currently reads
`GENERATED ALWAYS AS (days_overdue  daily_penalty_rate) STORED` — **the `*` is
missing** and the rest of the cell is italicised, because Word's autoformat
treated the asterisks as italic markers and consumed them. As saved, the
document defines the penalty column with no operator at all. Fixed in the HTML.

**It can happen again on paste.** Afterwards, check that cell reads
`days_overdue * daily_penalty_rate`; if autoformat fires, Ctrl+Z immediately, or
turn off File > Options > Proofing > AutoCorrect Options > AutoFormat As You
Type > "*Bold* and _italic_ with real formatting".

**The same gap exists in the appendix data dictionaries and is *not* fixed
here.** The Inventory and Deposits data dictionaries (old Tables 16 and 21) are
also missing these three columns — the columns appear nowhere in the document as
saved. That is outside Chapter 2 and outside what was scoped, but it is the same
contradiction and someone should close it before submission.

Notes on what it asserts:
- The three new columns are in: `Inventory.replacement_cost`,
  `Deposits.uncovered_amount`, `Deposits.uncovered_status`.
- `Deposits.rental_id` and `Late_Penalties.rental_id` are marked `FK,UK` — the
  UNIQUE is what makes those relationships 1:1.
- `Rental_Items` carries the composite `UNIQUE(rental_id, inventory_id)`; it is
  noted on both columns since Mermaid has no composite-key notation.
- `Damage_Assessments` is drawn **1:N** from `Rental_Items`, not 1:1. The
  service layer allows only one assessment per line, but there is **no UNIQUE
  constraint** on `rental_item_id` in the schema — so 1:N is what the database
  actually says, and the ERD documents the database.
- `Rentals ||--|{ Rental_Items` ("one or more") is the **business** rule,
  enforced in the service. The schema alone would permit a header with no
  lines. Worth knowing if a panelist asks.
- `Settings` is drawn unconnected because it has no foreign keys — it is the
  supplemental single-row config table, not one of the graded 11.

---

## 4. Section 2.4 — SQL queries (replaces Tables 3-12)

| File | Purpose |
|---|---|
| `s24-queries.html` | Open in a browser, Select All, Copy, paste into Word |
| `s24-notes.md` | Working notes: file:line for every query, commands run, judgment calls |

Both `.html` files declare `<meta charset="utf-8">`. Do not remove it — without
it a browser can fall back to windows-1252, and the em-dashes and the `ñ` in
"Parañaque City" paste into Word as mojibake. Verified: both pages decode as
UTF-8 with no mojibake.

Five queries, one per main module, producing **Tables 3-7**. Every result table
is real output captured against a throwaway database (`photo_rental_ch2`) built
from the committed `schema.sql` + `seed.sql` — so the numbers reproduce exactly
for anyone following the README. Your live `photo_rental` was never touched.

Every one of them is a read — nothing in this section mutates the database.

Read `s24-notes.md` before the defense — it has the `file:line` for every query
and records exactly what was simplified away.

### Rewritten simpler (2026-07-16)

The section used to show the queries **copied verbatim** from the code —
including a 6-way `OR` search with an HMAC gov-ID hash, the checkout
`SELECT ... FOR UPDATE` row-lock guard, and a report carrying five
`SUM(CASE WHEN ...)` expressions. On your instruction it now shows **the same
five modules' queries in simplified form**, so each one can be explained in a
breath. They escalate deliberately — one new idea per query:

| # | Table | Module | Shows |
|---|---|---|---|
| 1 | 3 | Customers | a `WHERE` filter — all active customers |
| 2 | 4 | Inventory | a two-table `JOIN` — available camera bodies |
| 3 | 5 | Rentals | `DATEDIFF` — overdue rentals and days late |
| 4 | 6 | Deposits | `GROUP BY` + `COUNT`/`SUM` — deposit totals by status |
| 5 | 7 | Late Penalties | a three-table `JOIN` + the generated `penalty_amount` |

**Simplified means the optional clauses were dropped, not that the SQL was
invented.** Each is the real query its module runs, minus the search filters
and `LIMIT`/`OFFSET` pagination the controller only adds on demand. Query 1's
`is_active = 1` is a real named filter in `customers.js`; Query 5 is nearly
verbatim. The intro no longer claims the queries are verbatim — that would now
be false.

Two consequences worth knowing before someone asks:

- **Table 6's totals differ from the old Table 7, and that is correct.** The
  old one was date-ranged and covered 17 deposits; this one has no date range
  and covers all **27** (11+9+5+2 — which matches the seed and is a free check
  that no row was missed).
- **Table 5's `days_overdue` is measured against `CURDATE()`**, so it grows by
  one each day. 55/47/38/19 are true as of the 16 July 2026 capture, and the
  prose says so.

**The font is fixed here: this file is now Arial 12pt**, matching the paper and
the rubric. It shipped Times New Roman before. **`s21`, `s23`, and `s25` still
have the wrong font** — that defect is still open in those three.

**Every cell was verified mechanically**, not proofread: the HTML tables were
parsed back out and diffed against fresh query output. 35 rows, exact match.
That check caught a real hand-transcription error (a `total_amount` of 4550.00
copied from the row above; the true value is 12950.00) — worth repeating on any
table typed from query output.

### The overdue flip was cut (2026-07-16)

The section used to carry a sixth query, the lazy overdue-status flip, and with
it an open question: it matched 0 rows on a fresh seed, because the seed places
its overdue rentals *directly* into `Overdue` status so the reports have data
whatever day the seed is loaded — leaving the flip nothing to do. Showing it
doing real work would have meant backdating a rental first, i.e. manufacturing
data to make a figure look better.

You cut the query instead, on the grounds that the section only needs five.
That settles the question rather than answering it, and it means no `UPDATE`
appears in 2.4 at all. The flip is still a real part of the system
(`markOverdue()`, run lazily ahead of every dashboard and rentals read) — it
just isn't documented here. `s24-notes.md` records the reasoning in case a
panelist asks why.

### The scratch database is still there

`photo_rental_ch2` still exists so you can check my work. It is completely
separate from `photo_rental`. Drop it whenever you like:

```
"C:\Program Files\MySQL\MySQL Server 8.4\bin\mysql.exe" -h 127.0.0.1 -u root -p -e "DROP DATABASE photo_rental_ch2;"
```

---

## 5. Section 2.5 — Functional requirements (replaces Table 13)

| File | Purpose |
|---|---|
| `s25-functional-requirements.html` | Open in a browser, Select All, Copy, paste into Word |
| `s25-notes.md` | Row-by-row change log with file:line evidence |

Full replacement Table 13, same `Module | Requirement | Description` shape.
32 requirement rows. Nine added, two corrected, none removed.

The two corrections were real errors:
- "Serialized Inventory Tracking" said the unit records its *"replacement
  value"*. There is no such column; it is `replacement_cost` (and
  `deposit_amount` was missing from the list entirely).
- "Availability Status Lifecycle" never said that a Lost or Total Loss unit is
  **Retired**.

**Decided (2026-07-16): no Input Validation row.** There is no dedicated Input
Validation row (phone/email format rules, no future acquired-date). Those rules
were verified to exist on both client and server, but every other row in this
table describes a capability rather than a field rule, so a validation row would
sit at the wrong grain. Left out deliberately — not an oversight, in case a
panelist asks.

**This table is now Table 8, not Table 13** — its caption in the HTML already
says so. See the renumbering map below.

---

## Nothing is open

All six slices are done. The three questions that were open on 2026-07-15 were
settled on 2026-07-16: 2.1's prose was written (section 1 above), the overdue
flip was cut from 2.4 (section 4), and the Input Validation row stays out
(section 5).

What is left is not a decision, it is the assembly — all of it in Word, by you:

1. **2.1** — paste `s21-business-process.html`, insert both SVGs where the
   dashed boxes are, delete the boxes. Figure 1's caption changes name.
2. **2.3** — paste `s23-erd-section.html`, replacing the whole section. Insert
   `erd.svg` where the dashed box is and delete the box. Then check the
   `penalty_amount` cell survived with its `*` (see §3).
3. **2.4** — paste `s24-queries.html`, replacing old Tables 3-12. It brings its
   own Tables 3-7.
4. **2.5** — paste `s25-functional-requirements.html`, replacing old Table 13.
   Its caption already says **Table 8**.
5. **Renumber every table from 2.5 onward** — see the map below.
6. Consider a **landscape section** for the two BPMN figures (see section 2).

### Renumbering map

2.4 used to run to Table 12 and now ends at Table 7, so **everything after it
moves up by five.** Word will not do this for you unless the document uses
field-based captions — and it doesn't. Check the cross-references in the prose
too, not just the captions.

| Section | Table | Was | Now |
|---|---|---|---|
| 2.2 | User Roles and Access | 1 | **1** (unchanged) |
| 2.3 | List of Tables and Fields | 2 | **2** (unchanged, patched) |
| 2.4 | Queries | 3-12 | **3-7** |
| 2.5 | Functional Requirements | 13 | **8** |
| 2.6 | Role privilege summary | 14 | **9** |
| Appendix | Data dictionaries (11 tables) | 15-25 | **10-20** |
| Appendix | Demonstration Accounts | 26 | **21** |

Figures are unaffected: Figures 1-3 keep their numbers, and nothing after them
was added or removed.
