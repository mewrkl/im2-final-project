# Working notes — Section 2.4 SQL Queries Used

Source tree: `C:\Users\PC\Downloads\im2-main` (branch `main`), read-only.
Database: `photo_rental_ch2` (throwaway scratch copy, built from the committed
`schema.sql` + `seed.sql`). Fingerprint confirmed before capture:
**20 customers / 40 inventory / 30 rentals / 27 deposits / 5 late penalties**.
The live `photo_rental` database was never touched.

All output captured **16 July 2026**.

MySQL client used throughout:
```
MYSQL="/c/Program Files/MySQL/MySQL Server 8.4/bin/mysql.exe"
"$MYSQL" --default-character-set=utf8mb4 -h 127.0.0.1 -u root -proot photo_rental_ch2 --table -e "<query>"
```

---

## The rewrite (2026-07-16) — simplified, on the owner's instruction

The section previously showed five queries **copied verbatim** from the
data-access layer, including a 6-way `OR` search with an HMAC gov-ID hash, a
`SELECT ... FOR UPDATE` row-lock guard, and a report with five conditional
`SUM(CASE WHEN ...)` expressions. Owner's call: **keep five queries, but
simplify the SQL itself as far as possible without misrepresenting the app.**
The goal is a section that can be explained at the defense in one breath per
query.

**What "simplified" means here, precisely.** Each query is still the real
query the module runs, against the real tables, with the *optional* clauses
removed — the search filters and the `LIMIT ?/OFFSET ?` pagination that the
controller only adds when the user asks for them. Nothing was invented and no
table or join was fabricated. Two examples of why this is honest rather than
convenient:

- Query 1's `WHERE is_active = 1` is a real, named filter in the app —
  `customers.js:36-38` pushes `is_active = ?` when the caller passes
  `isActive`. The section shows that filter with its parameter resolved to 1.
- Query 5 is very nearly verbatim already: `penalties.js:32-45` joins
  `Late_Penalties -> Rentals -> Customers` with the same
  `CONCAT(first_name, ' ', last_name)`. Only the optional status filter and
  pagination were dropped.

**The intro no longer claims the queries are verbatim** — that claim would now
be false. It says they are presented in simplified form with the optional
search/limit clauses omitted, which is what a panelist can verify against the
source.

The section still produces **Tables 3-7**, so the README's renumbering map
(2.5 = Table 8, 2.6 = Table 9, appendix = 10-20, accounts = 21) is unaffected.

**Font fixed:** the file now sets **Arial 12pt**, not Times New Roman. The
paper and the rubric are Arial; the old file shipped the wrong family. (The
same defect still stands in `s21`, `s23`, and `s25` — not fixed here.)

The design hook flags `Arial` as an "overused font" on lines 5 and 37. That is
a **false positive** in this context: the font is mandated by the rubric, and
this file is pasted into Word rather than shipped as a web page. Left as-is,
deliberately, and not suppressed with an ignore rule.

---

## The five queries, and why each was chosen

Chosen to escalate in difficulty, so each one introduces exactly one new idea
and the section teaches itself in order. One query per main module.

| # | Table | Module | The one new idea |
|---|---|---|---|
| 1 | 3 | Customers | a `WHERE` filter |
| 2 | 4 | Inventory | a two-table `JOIN` |
| 3 | 5 | Rentals | a date calculation (`DATEDIFF`) |
| 4 | 6 | Deposits | `GROUP BY` + `COUNT`/`SUM` |
| 5 | 7 | Late Penalties | a three-table `JOIN` + a generated column |

### Query 1 — List all active customers (Table 3)
- Source: `server/src/db/customers.js`, `buildFilter()` lines 22-43 (the
  `is_active = ?` condition at 36-38), `list()` lines 56-66.
- Dropped for simplicity: the 6-way `OR` prefix search and `gov_id_hash`
  equality, the `LIMIT ?/OFFSET ?` pager, and the companion `count()` query.
- Result: **18 of 20 rows** — the 2 deactivated accounts are excluded. That
  18-vs-20 gap is the point of the query and is called out in the prose; it is
  what proves the filter is doing something.
- Why this matters at the defense: customers are **deactivated, never
  deleted** (`customers.js:157` `setActive`), so `is_active` is what separates
  a live customer from a closed one.

### Query 2 — Available equipment in a category (Table 4)
- Source: `server/src/db/inventory.js` — the `JOIN Equipment_Categories` at
  line 13, `i.availability = ?` filter at line 29, `list()` lines 58-71.
- Dropped: the pager, the search filter, and 8 of the selected columns.
- Narrowed to `c.name = 'Camera Bodies'` **deliberately**: the unfiltered
  `availability = 'Available'` query returns **25 rows**, which is a wall of
  table in a paper. Camera Bodies returns **4 of the shop's 9 bodies** — small,
  real, and still demonstrates the join plus the ENUM filter. The prose says
  swapping the category name answers the same question for the other four.
- The join is not decoration: the category *name* only exists in
  `Equipment_Categories`, so without the join the result could only show a
  meaningless `category_id`.

### Query 3 — Overdue rentals and days late (Table 5)
- Source: `server/src/db/rentals.js` `listOverdue()` lines 184-201; the
  `DATEDIFF(CURDATE(), r.expected_return_date) AS days_overdue` is line 189,
  real and unmodified.
- Dropped: the `LEFT JOIN Rental_Items` + `COUNT(...) AS item_count` +
  `GROUP BY`, the optional customer search, the pager.
- **`days_overdue` is measured against `CURDATE()`, so it changes every day.**
  The 55/47/38/19 in Table 5 are true as of the 16 July 2026 capture and the
  prose says so. If the table is recaptured later the numbers will be larger —
  that is the query working, not a defect. (These four values match the
  previous capture exactly, which cross-checks the scratch DB is pristine.)
- Honest gap worth knowing: the companion "due today" list
  (`listDueToday()` lines 159-168) returns **0 rows** on this seed — no Active
  rental happens to fall due on the capture date. It is not shown in the
  section at all now, so this is no longer a presentation problem.

### Query 4 — Deposit money by status (Table 6)
- Source: `server/src/db/reports.js` `depositSummary()` lines 117-137
  (`GROUP BY d.status` at line 132).
- Dropped, and this is the biggest simplification in the section: the
  `JOIN Rentals` + the `rental_date` date-range `WHERE`, and **five** of the
  seven aggregate expressions — `SUM(COALESCE(refund_amount,0))`,
  `SUM(amount - COALESCE(refund_amount,0))`, `SUM(COALESCE(uncovered_amount,0))`
  and the `SUM(CASE WHEN uncovered_status='Outstanding' ...)`. What is left is
  `COUNT(*)` and `SUM(amount)` — one count, one total, per group.
- **The numbers therefore differ from the old Table 7, and that is expected,
  not an error.** The old version was date-ranged to 2026-05-01..2026-07-31 and
  covered 17 deposits; this one has no date range and covers **all 27**
  (11 + 9 + 5 + 2 = 27, which matches the seed fingerprint — a built-in check
  that no row was missed, and it is stated in the prose as such).
- Cost of the simplification, in case a panelist asks: the uncovered-balance
  columns (`uncovered_amount`, `uncovered_status`) are real and do real work —
  a Forfeited deposit can still fall short of the customer's charges. The
  simplified query does not show them. They are documented in §2.3's Table 2
  and in the ERD, so nothing is hidden; they just did not belong in a query
  chosen to demonstrate `GROUP BY`.

### Query 5 — Late penalties with the customer charged (Table 7)
- Source: `server/src/db/penalties.js` `list()` lines 32-45. Closest to
  verbatim of the five — same three-table join, same `CONCAT`.
- Dropped: the optional `status` filter, the conditional `ORDER BY`
  (`assessed_at ASC` when filtering Pending, else `DESC`), the pager, and the
  `resolution_method`/`assessed_at` columns. Ordered by `penalty_amount DESC`
  instead, which makes the arithmetic below easy to read down the column.
- Result: all **5** penalties (matches fingerprint).
- **`penalty_amount` is a STORED GENERATED column** —
  `GENERATED ALWAYS AS (days_overdue * daily_penalty_rate) STORED`. Verified in
  every row of the output: 5x150=750, 4x150=600, 4x150=600, 3x150=450,
  3x150=450. This is the strongest single row of evidence in the section: the
  database computes the money, so the figure cannot disagree with the two
  columns beside it.
- Ties into a known Word defect: the `*` in that generated-column expression is
  eaten by Word's autoformat on paste (see the README's §2.3 note). Query 5's
  prose writes the multiplication as the `&times;` entity rather than `*`
  precisely so it cannot be silently swallowed the same way.

---

## Verification

**Every cell in all five tables was checked against the database
mechanically, not by eye** — the HTML `<tbody>` rows were parsed back out,
normalised, and diffed against fresh query output. **35 rows, exact match, zero
differences.**

That check earned its keep: it caught a real error I had introduced by hand.
Table 5's Mark Villanueva row had `total_amount` **4550.00**, copied from the
row above it; the true value is **12950.00**. Fixed and re-verified. The
lesson is the general one — transcribing query output into HTML by hand is a
copy-paste error waiting to happen, so diff it back against the source rather
than proofreading it.

Also confirmed: captions run **Table 3-7**; zero occurrences of
"Times New Roman"; `<meta charset="utf-8">` present; the file decodes as valid
UTF-8.

---

## Cut earlier, still worth knowing at the defense

**The `SELECT ... FOR UPDATE` row-lock guard** (`inventory.js` `lockByIds()`
lines 172-182) was Query 3 in the previous version and is **gone** from the
section under this rewrite — it is the least simple query in the codebase.
It is, however, the mechanism that stops two staff double-booking the same
camera: every requested unit is locked inside the checkout transaction, ids
sorted ascending so concurrent checkouts cannot deadlock, and availability is
re-read under the lock before anything is written. If a panelist asks how
double-booking is prevented, that is the answer — it is simply not one of the
five queries the section documents.

**The lazy overdue flip** (`rentals.js` `markOverdue()` lines 41-63) was cut
earlier, on 2026-07-16, and stays cut. It matches 0 rows on a fresh seed,
because the seed places its overdue rentals *directly* into `Overdue` status so
the reports have data whatever day the seed is loaded. Showing it doing real
work would have meant backdating a rental first — manufacturing data to make a
figure look better. Cutting it settles that rather than answering it. It is
still real and still runs ahead of every dashboard and rentals read.

**Standing constraint, kept because it has bitten this project twice:** a
backdate must move **both** `rental_date` and `expected_return_date`, because
`chk_rentals_expected` requires `expected_return_date >= DATE(rental_date)`.

**Dropped in an earlier round and not revived:** the deposit settlement
suggestion (`deposits.js` `getSuggestion()` lines 164-183). It is structurally
undemonstrable from seed data alone — every seeded deposit with a real claim
against it is already resolved rather than Held, because `Late_Penalties` rows
are only inserted at actual-return time. Showing it would have required
mutating the database first.

---

## Nothing found broken

No schema or seed anomalies. The only error found anywhere in this pass was my
own transcription slip in Table 5, described above. No ADR numbers,
`D`-decision codes, file paths, F-numbers, or section symbols were carried into
the HTML — those live only in this notes file.
