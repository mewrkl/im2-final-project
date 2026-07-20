# Section 2.3 — working notes

Source of truth: `im2-main`, branch `main`, HEAD `e0f9f03` (2026-07-16).
Schema read from `db/schema.sql`; §2.3 read out of `IM2 Final Documentation.docx`.

> **SUPERSEDED 2026-07-20 — read this first.** These notes were written on
> 2026-07-16 and their central premise ("no new tables — nothing to regenerate")
> was true *then* but is **false now.** The 2026-07-19 batch added a graded table,
> `Maintenance_Events` (ADR-0025), taking the domain set to **11 graded tables (13
> `CREATE TABLE`s)**, and changed several boxes: `Deposits.method` split into
> collection/refund/balance method+reference pairs (ADR-0020); `Maintenance_Logs`
> gained the 6-stage+Cancelled enum (ADR-0024) and `estimated_cost`/`actual_cost`
> (ADR-0026); `Damage_Assessments` gained the void lifecycle (ADR-0031);
> `Late_Penalties` gained payment/attribution/waiver columns (ADR-0020/0030);
> `Rentals.status` dropped `Reserved`/`Cancelled` (ADR-0023). `erd.mmd` and
> `s23-erd-section.html` were updated 2026-07-20; **`erd.svg`/`erd.png` are stale
> and MUST be re-exported** from the current `erd.mmd`. The count claims below
> ("the graded 10", "12 CREATE TABLE") are the 2026-07-16 numbers, kept as the
> record of that day — the current numbers are 11 and 13.

## The premise checked first: no new tables

The question that started this slice was whether the schema gained **tables**.
It did not. `schema.sql` has the same 12 `CREATE TABLE` statements it has had
since `ad00de7` — the graded 10, plus `Settings` and `sessions` as supplemental.
The last commit to touch `schema.sql` at all is `d50b46e`, and it added
**columns, not tables**:

| Commit | What it added to the schema |
|---|---|
| `790ab7a` | `Settings.shop_name` / `shop_address` / `shop_phone` |
| `b149e2b` | `Inventory.replacement_cost`, `Deposits.uncovered_amount`, `Deposits.uncovered_status` |

So **no relationship changed, and the ERD's boxes and crow's feet are the same
set they always were.** What was stale was the *field list inside* two of the
boxes — and Table 2, which lists every field flat.

## The ERD did not need recreating

`erd.mmd` was regenerated from `schema.sql` on 2026-07-16 and already carries all
three columns. Verified rather than assumed — `erd.svg` was grepped for each:

```
replacement_cost  -> 1 hit
uncovered_amount  -> 1 hit
uncovered_status  -> 1 hit
shop_name         -> 1 hit
sessions          -> 0 hits (deliberate, see below)
```

`erd.svg` / `erd.png` are exports of that same `erd.mmd` (mtimes 01:05 → 01:10 →
01:11). **Nothing here was rebuilt**, because rebuilding it would have produced
a byte-for-byte equivalent figure and thrown away a known-good export.

### The PNG was verified on its own pixels, not by inheritance

A grep of `erd.svg` says nothing about `erd.png` — a raster can easily be a
stale export of an older source, which is exactly what happened to Figure 1's
`.svg`/`.png` on 2026-07-16 (the picture bound for Word still contained a
deleted subprocess, and nothing warned). Mtime ordering is suggestive, not
proof, so the PNG was checked directly:

- `erd.png` is **9364 x 5442**; the SVG viewBox is **4682.37 x 2721**. Derived
  scale **1.9998** — a clean 2x raster of this exact viewport.
- Each of the three labels was located in the **current** SVG's DOM, its
  position converted from SVG user units into PNG pixel coordinates, and the
  **PNG's own pixels** cropped at that spot and read.

All three render correctly at their computed coordinates:

| Column | SVG units | PNG px | What the PNG pixels show |
|---|---|---|---|
| `replacement_cost` | (3254, 897) | (6508, 1793) | `replacement_cost` / `NOT NULL DEFAULT 0.00, C…` |
| `uncovered_amount` | (150, 1543) | (299, 3087) | `uncovered_amount` / `NULL, CHECK > 0 - bala…` |
| `uncovered_status` | (150, 1582) | (299, 3165) | `uncovered_status` / `Outstanding \| Paid \| …` |

**This is a positional check, and that is the point.** Had the PNG been a raster
of an older `erd.mmd`, coordinates derived from today's SVG would have landed on
the wrong rows or on blank canvas — the labels could not line up by luck. They
line up in two widely separated regions of the image. The harness is also
self-controlling: `uncovered_amount` and `uncovered_status` sit 78 px apart and
return **different adjacent rows**, which is only possible if the crop is
genuinely tracking coordinates rather than returning a fixed region.

Conclusion: **`erd.png` and `erd.svg` both hold up and are safe to drop into
Word as-is.** Prefer the SVG (Word keeps it vector, so it stays sharp at any
size); the PNG is the fallback.

`sessions` is absent from the ERD on purpose. It is the express-session store
(ADR-0003), holds no business data, and has no foreign keys. §2.3's closing
sentence already accounts for it in prose, so the figure and the text agree.

## Table 2 was built by transforming the docx, not retyping it

`s23-erd-section.html` replaces **all of §2.3**: heading, intro paragraph,
Figure 3 placeholder, caption, the ERD-walkthrough paragraph, Table 2's caption,
Table 2 in full (98 rows), and the closing session-store sentence.

The 95 existing rows were **extracted from `word/document.xml` and passed
through untouched** rather than re-keyed, so they cannot drift from what is in
the document today. The generator asserts on every edit point (it throws if a
cell is not in the exact state it expects) and asserts the final row count. The
result was then diffed back against the original:

```
ADDED (3):   Inventory.replacement_cost, Deposits.uncovered_amount, Deposits.uncovered_status
CHANGED (2): Inventory.acquired_date (Constraints), Late_Penalties.penalty_amount (Constraints)
DROPPED (0): none
relative order of the 95 kept rows identical: true
```

And cross-checked column-for-column against `schema.sql` — all 11 tables match
exactly, **field order included**. That check is what would have caught a fourth
missing column had one existed; it found none.

## The four edits

1. **`Inventory.replacement_cost`** — new row, after `deposit_amount`.
2. **`Deposits.uncovered_amount` + `uncovered_status`** — new rows, after
   `resolved_at`. The paired `CHECK` is written on **both** rows deliberately:
   it is one constraint governing two columns, and Table 2 lists constraints
   per field, so a reader looking up either column has to see it.
3. **`Inventory.acquired_date`** — Constraints cell was `NULL`, now names the
   `>= '1900-01-01'` CHECK. Worth knowing if questioned, because the obvious
   rule is not the one that is there: the constraint is **not**
   `acquired_date <= CURDATE()`. MySQL 8 rejects non-deterministic functions
   inside a CHECK (errno 3814), so "not in the future" cannot live in the schema
   at all — it is enforced in `inventory.service.js`. The DB check catches a
   mistyped year (`1025-01-01` for `2025-01-01`), a deterministic sanity floor.

### 4. The multiplication sign Word ate

`Late_Penalties.penalty_amount` reads in the saved document as:

```
GENERATED ALWAYS AS (days_overdue  daily_penalty_rate) STORED
```

The `*` is **gone**, and the rest of the cell is italicised. That is Word's
autoformat treating the asterisks as italic markers and consuming them. This was
not a known issue — it surfaced only because the cells were read out of the XML
instead of off the screen. As saved, the document defines the penalty column
with **no operator at all**, which is exactly the cell a panelist asking "how is
the penalty computed?" would be pointed at. The HTML restores the `*`.

**This bites again on paste if the text goes in as-is.** After pasting, check
that cell still reads `days_overdue * daily_penalty_rate`. If Word eats it a
second time, undo the autoformat with Ctrl+Z immediately after it fires, or turn
off File > Options > Proofing > AutoCorrect Options > AutoFormat As You Type >
"*Bold* and _italic_ with real formatting".

## Relationship to `s23-table2-patch.html`

The patch file is now **superseded** by `s23-erd-section.html` and is kept only
as a fallback. Use one or the other, never both:

- **`s23-erd-section.html`** — replace the whole section. Preferred; it is the
  one that has been diffed against both the docx and `schema.sql`.
- **`s23-table2-patch.html`** — surgical alternative if you would rather not
  disturb Table 2's existing Word formatting. **It does not carry the
  `penalty_amount` fix**, which was found after it was written; apply that cell
  by hand if you go this route.

## Prose: checked, not rewritten

Both paragraphs were re-read against the schema and are accurate, so they are
carried over verbatim. Two things a panelist could reasonably probe:

- "ten domain tables in 3NF plus a single-row configuration table" — correct;
  `sessions` is the 12th and the closing sentence covers it.
- "A returned Rental_Items line **can be attached to** a Damage_Assessments
  row." The ERD draws this **1:N**, not 1:1, and that is deliberate: the service
  layer permits only one assessment per line, but there is **no UNIQUE
  constraint** on `rental_item_id`. 1:N is what the database actually says, and
  the ERD documents the database.
