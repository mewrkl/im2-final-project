// Executor-first (ADR-0005): every function takes its executor (pool or a
// transaction connection) as the first argument. This module is read-only —
// every current call site passes `pool` (ADR-0009: markOverdue never runs
// inside a transaction). Explicit column lists throughout, no `SELECT *`.


const LIST_COLUMNS = `
  r.rental_id, r.customer_id, CONCAT(c.first_name, ' ', c.last_name) AS customer_name,
  r.rental_date, r.expected_return_date, r.actual_return_date, r.status, r.total_amount
`;

const LIST_JOIN = `
  FROM Rentals r
  JOIN Customers c ON c.customer_id = r.customer_id
  LEFT JOIN Rental_Items ri ON ri.rental_id = r.rental_id
  LEFT JOIN Deposits d ON d.rental_id = r.rental_id
`;

/**
 * The ADR-0009 lazy flip. Always run on the pool (autocommit) — never inside
 * a transaction. Idempotent: only rows currently Active, not yet returned,
 * and past their expected return date flip to Overdue. Reserved/Cancelled are
 * untouched; Returned can never regress.
 *
 * Two statements, not one, and that is the whole point (ADR-0014). A single
 * `UPDATE ... WHERE status = 'Active' ...` is driven by `idx_rentals_status`,
 * so it holds index locks and then waits for the PRIMARY rows it updates —
 * the opposite order from a concurrent return, which holds its PRIMARY row
 * (`SELECT ... FOR UPDATE`) and then waits to maintain that same index. The
 * cycle deadlocked (errno 1213) and InnoDB rolled a victim back into a bare
 * HTTP 500. Selecting the candidates first and updating them BY PRIMARY KEY
 * makes both sides take PRIMARY before the index, so the cycle cannot form
 * (verified with EXPLAIN: `key: PRIMARY`, where the one-statement form
 * reported `key: idx_rentals_status`).
 *
 * The gap between the two statements is benign: the UPDATE re-checks the same
 * predicate, so a row that stopped being Active in between is simply not
 * flipped. The SELECT is a plain non-locking read — it must not be `FOR
 * UPDATE`, which would reintroduce the very index-then-PRIMARY order this
 * removes.
 */
export async function markOverdue(executor) {
  const [candidates] = await executor.query(
    `SELECT rental_id
       FROM Rentals
      WHERE status = 'Active'
        AND actual_return_date IS NULL
        AND expected_return_date < CURDATE()`
  );
  if (candidates.length === 0) {
    // Nothing to flip. Also guards the UPDATE below: `IN ()` is a syntax error.
    return;
  }

  await executor.query(
    `UPDATE Rentals
        SET status = 'Overdue'
      WHERE rental_id IN (?)
        AND status = 'Active'
        AND actual_return_date IS NULL
        AND expected_return_date < CURDATE()`,
    [candidates.map((row) => row.rental_id)]
  );
}

// Escapes LIKE metacharacters (\, %, _) so a search term containing them is
// treated as a literal prefix, not a wildcard pattern — mirrors
// db/customers.js's helper of the same name.
function escapeLikePrefix(term) {
  return term.replace(/[\\%_]/g, '\\$&');
}

// ---- Settlement partition (?settlement= filter + rentals summary) ---------
//
// A Returned rental (the only closed state — ADR-0023 removed
// Reserved/Cancelled, and deposits.service.js's RESOLVABLE_RENTAL_STATUSES
// matches) is `unsettled` until its money story fully closes: either the
// deposit is still Held (never resolved) or it was resolved with an
// Outstanding shortfall. That second subset is `balance_owed` — an
// ESCALATION of unsettled, not a sibling — so unsettled ⊇ balance_owed,
// and `completed` is everything else. Active + Overdue + unsettled +
// completed therefore partitions ALL rentals.
//
// That partition is a property of THESE PREDICATES, not of any screen: the
// Rentals page now also lists `balance_owed` as its own bar, so its
// sections deliberately double-count and must never be summed. Read the
// partition claim as "these four slices cover every rental exactly once",
// nothing more.
//
// The Held/Outstanding branches can't both be true for one row: a Held
// deposit's uncovered_status is NULL. That invariant is APP-enforced
// (deposits.service.resolve writes uncovered_* only in the same UPDATE
// that moves status off 'Held'), NOT schema-enforced —
// `chk_deposit_uncovered_pair` only pairs the two uncovered columns'
// NULLness and would not reject a Held+Outstanding row.
//
// Defined once here and consumed by BOTH buildConditions (so list() and
// count() filter identically) and the summary queries — the card counts on
// the Rentals page and the filtered tables they open share this single
// source. EXISTS subqueries (own alias d2, never LIST_JOIN's `d`) so the
// ungrouped count() stays cardinality-safe with no extra join.
const CLOSED_RENTAL_CONDITION = `r.status = 'Returned'`;
const HELD_DEPOSIT_EXISTS = `EXISTS (
  SELECT 1 FROM Deposits d2 WHERE d2.rental_id = r.rental_id AND d2.status = 'Held')`;
const OUTSTANDING_DEPOSIT_EXISTS = `EXISTS (
  SELECT 1 FROM Deposits d2 WHERE d2.rental_id = r.rental_id AND d2.uncovered_status = 'Outstanding')`;

export const SETTLEMENT_CONDITIONS = Object.freeze({
  unsettled: `(${CLOSED_RENTAL_CONDITION} AND (${HELD_DEPOSIT_EXISTS} OR ${OUTSTANDING_DEPOSIT_EXISTS}))`,
  balance_owed: `(${CLOSED_RENTAL_CONDITION} AND ${OUTSTANDING_DEPOSIT_EXISTS})`,
  completed: `(${CLOSED_RENTAL_CONDITION} AND NOT ${HELD_DEPOSIT_EXISTS} AND NOT ${OUTSTANDING_DEPOSIT_EXISTS})`,
});

// Per-row twin of SETTLEMENT_CONDITIONS for list rows: the most specific
// state a Returned rental is in (NULL for Active/Overdue). Display-only —
// the stored status stays the physical fact (gear came back); this is money
// state derived from the Deposit at read time, the same
// derive-don't-denormalize call as the filter itself (ADR-0022). Built
// from the same fragments, so a row's badge can never disagree with the
// ?settlement= slice that lists it. Outstanding is tested BEFORE Held so a
// balance-owed row keeps its escalated badge inside the (superset)
// unsettled slice — and so escalation would still win if the app-enforced
// Held⇒no-uncovered invariant were ever violated.
const SETTLEMENT_STATE_COLUMN = `CASE
    WHEN NOT (${CLOSED_RENTAL_CONDITION}) THEN NULL
    WHEN ${OUTSTANDING_DEPOSIT_EXISTS} THEN 'balance_owed'
    WHEN ${HELD_DEPOSIT_EXISTS} THEN 'unsettled'
    ELSE 'completed'
  END AS settlement_state`;

// Shared condition builder — list(), count(), and listOverdue() must never
// drift on what `search` means. Only references r./c. columns (settlement
// adds self-contained EXISTS subqueries), so it's equally valid against the
// grouped list query, the ungrouped count query below, and listOverdue()'s
// own status-pinned WHERE clause.
function buildConditions({ status, customerId, search, settlement } = {}) {
  const conditions = [];
  const params = [];

  if (status) {
    conditions.push('r.status = ?');
    params.push(status);
  }
  if (settlement) {
    const condition = SETTLEMENT_CONDITIONS[settlement];
    if (!condition) {
      // The service validates against ENUMS.rentalSettlement before this
      // runs — reaching here is a programming error, not bad user input.
      throw new Error(`Unknown settlement filter: ${settlement}`);
    }
    conditions.push(condition);
  }
  if (customerId) {
    conditions.push('r.customer_id = ?');
    params.push(customerId);
  }
  if (search) {
    const prefix = `${escapeLikePrefix(search)}%`;
    conditions.push(
      `(CONCAT(c.first_name, ' ', c.last_name) LIKE ? OR c.first_name LIKE ?
        OR c.last_name LIKE ? OR CAST(r.rental_id AS CHAR) LIKE ?)`
    );
    params.push(prefix, prefix, prefix, prefix);
  }

  return { conditions, params };
}

function buildFilter(filters) {
  const { conditions, params } = buildConditions(filters);
  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  return { where, params };
}

/**
 * Lists rentals, newest first, one row per rental with an aggregated
 * `item_count`. `status`, `customerId`, and `search` (prefix-matches
 * customer name or the rental #) are optional and AND-combine. GROUP BY
 * includes both r.rental_id and c.customer_id (each a primary key) so every
 * non-aggregated selected column is functionally dependent under
 * ONLY_FULL_GROUP_BY.
 *
 * `{ limit, offset }` is optional — omitted returns every matching row
 * unchanged (dashboard.service.js's `list(pool, { status: 'Active' })` reuse
 * depends on this); when provided, `LIMIT ? OFFSET ?` is appended after
 * ORDER BY.
 */
export async function list(executor, { status, customerId, search, settlement } = {}, { limit, offset } = {}) {
  const { where, params } = buildFilter({ status, customerId, search, settlement });
  const allParams = [...params];

  let sql = `SELECT ${LIST_COLUMNS}, ${SETTLEMENT_STATE_COLUMN},
       COUNT(ri.rental_item_id) AS item_count, MAX(d.amount) AS deposit_amount
     ${LIST_JOIN}
     ${where}
     GROUP BY r.rental_id, c.customer_id
     ORDER BY r.rental_date DESC`;
  if (limit !== undefined) {
    sql += ' LIMIT ? OFFSET ?';
    allParams.push(limit, offset);
  }

  const [rows] = await executor.query(sql, allParams);
  return rows;
}

/**
 * Total matching-rental count for the same filter `list` uses. Deliberately
 * NOT `SELECT COUNT(*) FROM (list's grouped query)` — the WHERE clause only
 * ever references r./c. columns, so counting Rentals rows directly (no
 * Rental_Items join, no GROUP BY) gives the identical number of groups
 * `list` would produce, without re-deriving item_count. Same WHERE builder
 * as list(), so the two can't drift on which rentals match.
 */
export async function count(executor, { status, customerId, search, settlement } = {}) {
  const { where, params } = buildFilter({ status, customerId, search, settlement });
  const [rows] = await executor.query(
    `SELECT COUNT(*) AS total FROM Rentals r JOIN Customers c ON c.customer_id = r.customer_id ${where}`,
    params
  );
  return rows[0].total;
}

/**
 * Due-today operational view: same row shape as `list`, filtered to Active
 * rentals whose expected_return_date is today — the day-of warning that
 * precedes the lazy Active->Overdue flip, not a replacement for it.
 */
export async function listDueToday(executor) {
  const [rows] = await executor.query(
    `SELECT ${LIST_COLUMNS}, COUNT(ri.rental_item_id) AS item_count, MAX(d.amount) AS deposit_amount
     ${LIST_JOIN}
     WHERE r.status = 'Active' AND r.expected_return_date = CURDATE()
     GROUP BY r.rental_id, c.customer_id
     ORDER BY r.rental_date DESC`
  );
  return rows;
}

/**
 * Overdue operational view: same row shape as `list` plus `days_overdue`.
 * After the flip, `status = 'Overdue'` alone is the truth — no date
 * re-derivation in the WHERE clause. `search` (prefix-matches customer name
 * or the rental #) reuses the same `buildConditions` predicate/escaping as
 * `list`/`count` so this view can never drift from theirs — it's AND-ed
 * onto the fixed `status = 'Overdue'` condition below.
 *
 * `{ limit, offset }` is optional — omitted (dashboard.service.js's direct,
 * unpaginated reuse) returns every overdue rental unchanged; when provided,
 * `LIMIT ? OFFSET ?` is appended; the count to pair with a limited call is
 * `count(executor, { status: 'Overdue', search })`, which already matches
 * this WHERE clause exactly.
 */
export async function listOverdue(executor, { limit, offset, search } = {}) {
  const { conditions, params: searchParams } = buildConditions({ search });
  const where = [`r.status = 'Overdue'`, ...conditions].join(' AND ');

  let sql = `SELECT ${LIST_COLUMNS}, COUNT(ri.rental_item_id) AS item_count, MAX(d.amount) AS deposit_amount,
            DATEDIFF(CURDATE(), r.expected_return_date) AS days_overdue
     ${LIST_JOIN}
     WHERE ${where}
     GROUP BY r.rental_id, c.customer_id
     ORDER BY days_overdue DESC`;
  const params = [...searchParams];
  if (limit !== undefined) {
    sql += ' LIMIT ? OFFSET ?';
    params.push(limit, offset);
  }
  const [rows] = await executor.query(sql, params);
  return rows;
}

// ---- Summary/overview aggregates (GET /api/rentals/summary) ---------------

/**
 * Per-status counts + frozen-bill sums for the summary cards. GROUP BY on
 * the same Rentals table buildConditions targets — count()'s Customers
 * inner join rides a NOT-NULL FK, so each status's `count` here equals
 * count(executor, { status }) exactly, the total the filtered table shows.
 * Absent statuses are zero-filled by the service (enum order, ADR-0004).
 */
export async function summaryByStatus(executor) {
  const [rows] = await executor.query(
    `SELECT r.status, COUNT(*) AS count, COALESCE(SUM(r.total_amount), 0.00) AS total_amount
       FROM Rentals r
      GROUP BY r.status`
  );
  return rows;
}

/**
 * The two settlement money figures for the summary cards: deposit cash
 * still Held on closed rentals (the unsettled card's liability) and
 * uncovered shortfall still Outstanding (the receivable behind the
 * unsettled card's escalation line and the balance-owed table view).
 * Same CLOSED_RENTAL_CONDITION the SETTLEMENT_CONDITIONS
 * filters use; all money math in SQL (DECIMAL strings out, ADR-0006/0007).
 * The card COUNTS deliberately don't come from here — the service reuses
 * count(pool, { settlement }) so cards and tables share one query path.
 */
export async function settlementTotals(executor) {
  const [rows] = await executor.query(
    `SELECT
       COALESCE(SUM(CASE WHEN d.status = 'Held' THEN d.amount END), 0.00) AS held_total,
       COALESCE(SUM(CASE WHEN d.uncovered_status = 'Outstanding' THEN d.uncovered_amount END), 0.00) AS outstanding_total
       FROM Deposits d
       JOIN Rentals r ON r.rental_id = d.rental_id
      WHERE ${CLOSED_RENTAL_CONDITION}`
  );
  return rows[0];
}

/**
 * Worst overdue day-count for the Overdue card's secondary line — the same
 * DATEDIFF expression listOverdue derives days_overdue from, so the card
 * agrees with the top row of the overdue table. NULL when nothing is
 * Overdue (the service passes that through; the client omits the line).
 */
export async function maxDaysOverdue(executor) {
  const [rows] = await executor.query(
    `SELECT MAX(DATEDIFF(CURDATE(), r.expected_return_date)) AS max_days
       FROM Rentals r
      WHERE r.status = 'Overdue'`
  );
  return rows[0].max_days;
}

/**
 * Fully-settled rentals whose return landed in the current calendar month —
 * the Completed card's secondary line. Same `completed` fragment the
 * ?settlement=completed filter uses, narrowed by month in SQL (no JS date
 * math, ADR-0006). "This month" keys off actual_return_date: completion has
 * no timestamp of its own — settlement is derived, not stamped.
 */
export async function completedThisMonth(executor) {
  const [rows] = await executor.query(
    `SELECT COUNT(*) AS count
       FROM Rentals r
      WHERE ${SETTLEMENT_CONDITIONS.completed}
        AND r.actual_return_date >= DATE_FORMAT(CURDATE(), '%Y-%m-01')`
  );
  return rows[0].count;
}

/**
 * Full header for one rental: joined to Customers (masked identity fields
 * only — name, phone, gov_id_type, gov_id_last4, is_active; never
 * gov_id_hash) and Staff_Users (display name only). Returns undefined when
 * no such rental exists.
 */
export async function getById(executor, id) {
  const [rows] = await executor.query(
    `SELECT r.rental_id, r.customer_id, r.staff_id, r.rental_date,
            r.expected_return_date, r.actual_return_date, r.status,
            r.total_amount, r.notes,
            c.first_name AS customer_first_name, c.last_name AS customer_last_name,
            c.phone AS customer_phone, c.gov_id_type AS customer_gov_id_type,
            c.gov_id_last4 AS customer_gov_id_last4, c.is_active AS customer_is_active,
            s.full_name AS staff_name
       FROM Rentals r
       JOIN Customers c ON c.customer_id = r.customer_id
       JOIN Staff_Users s ON s.staff_id = r.staff_id
      WHERE r.rental_id = ?`,
    [id]
  );
  return rows[0];
}

/** Line items for one rental, with unit/category context, oldest-first (insertion order). */
export async function listItems(executor, rentalId) {
  const [rows] = await executor.query(
    `SELECT ri.rental_item_id, ri.inventory_id, i.serial_number, i.brand, i.model,
            ec.name AS category_name, ri.daily_rate, ri.line_subtotal,
            ri.checkout_condition, ri.returned_at, ri.return_condition,
            i.replacement_cost
       FROM Rental_Items ri
       JOIN Inventory i ON i.inventory_id = ri.inventory_id
       JOIN Equipment_Categories ec ON ec.category_id = i.category_id
      WHERE ri.rental_id = ?
      ORDER BY ri.rental_item_id`,
    [rentalId]
  );
  return rows;
}

/** The 1:1 deposit row for a rental, or undefined if none exists. */
export async function getDeposit(executor, rentalId) {
  const [rows] = await executor.query(
    `SELECT deposit_id, rental_id, amount, status, refund_amount,
            collection_method, reference_no, refund_method, refund_reference_no, resolved_at,
            uncovered_amount, uncovered_status, balance_method, balance_reference_no, notes
       FROM Deposits
      WHERE rental_id = ?`,
    [rentalId]
  );
  return rows[0];
}

/**
 * The 1:1 penalty row for a rental, or undefined if none exists.
 * penalty_amount is a STORED generated column — read-only here, never
 * written (ADR-0007).
 */
export async function getPenalty(executor, rentalId) {
  const [rows] = await executor.query(
    `SELECT penalty_id, rental_id, days_overdue, daily_penalty_rate, penalty_amount,
            status, resolution_method, payment_method, reference_no, assessed_at
       FROM Late_Penalties
      WHERE rental_id = ?`,
    [rentalId]
  );
  return rows[0];
}

/** List-shaped rental rows for one customer. */
export async function listForCustomer(executor, customerId) {
  return list(executor, { customerId });
}

/** A unit's line-item rental history, newest first. */
export async function listForInventory(executor, inventoryId) {
  const [rows] = await executor.query(
    `SELECT r.rental_id, r.rental_date, r.expected_return_date, r.actual_return_date,
            r.status, CONCAT(c.first_name, ' ', c.last_name) AS customer_name,
            ri.daily_rate, ri.line_subtotal, ri.returned_at, ri.return_condition
       FROM Rental_Items ri
       JOIN Rentals r ON r.rental_id = ri.rental_id
       JOIN Customers c ON c.customer_id = r.customer_id
      WHERE ri.inventory_id = ?
      ORDER BY r.rental_date DESC`,
    [inventoryId]
  );
  return rows;
}

/**
 * Checkout step 4 (ADR-0005 transaction, structure.md §2): inserts the
 * Rentals header. `rental_date` and `status` come from column defaults
 * ('Active') — never set from JS. `staff_id` must be the session user's id,
 * never a body value (enforced by the caller). Returns insertId.
 */
export async function create(executor, { customer_id, staff_id, expected_return_date, notes }) {
  const [result] = await executor.query(
    `INSERT INTO Rentals (customer_id, staff_id, expected_return_date, notes)
     VALUES (?, ?, ?, ?)`,
    [customer_id, staff_id, expected_return_date, notes]
  );
  return result.insertId;
}

/**
 * Checkout step 5: inserts one Rental_Items line, snapshotting `daily_rate`
 * off the just-locked Inventory row and computing `line_subtotal` entirely in
 * SQL (D8/A6, ADR-0006/0007) — GREATEST(..., 1) enforces the same-day
 * minimum-1-day charge. No JS arithmetic ever touches a rate or subtotal.
 */
export async function insertItem(executor, { rentalId, inventoryId, checkoutCondition }) {
  await executor.query(
    `INSERT INTO Rental_Items
       (rental_id, inventory_id, daily_rate, checkout_condition, line_subtotal)
     SELECT r.rental_id, i.inventory_id, i.daily_rate, ?,
            GREATEST(DATEDIFF(r.expected_return_date, DATE(r.rental_date)), 1)
              * i.daily_rate
       FROM Rentals r
       JOIN Inventory i ON i.inventory_id = ?
      WHERE r.rental_id = ?`,
    [checkoutCondition, inventoryId, rentalId]
  );
}

/** Checkout step 6: freezes Rentals.total_amount as the sum of its lines' subtotals. */
export async function setTotal(executor, rentalId) {
  await executor.query(
    `UPDATE Rentals
        SET total_amount = (SELECT COALESCE(SUM(line_subtotal), 0) FROM Rental_Items WHERE rental_id = ?)
      WHERE rental_id = ?`,
    [rentalId, rentalId]
  );
}

/**
 * Checkout step 9: reads back the committed rental_id/status/total_amount
 * inside the same transaction, before commit — the response is built from
 * DB truth, never recomputed in JS.
 */
export async function getCheckoutResult(executor, rentalId) {
  const [rows] = await executor.query(
    `SELECT rental_id, status, total_amount FROM Rentals WHERE rental_id = ?`,
    [rentalId]
  );
  return rows[0];
}

/**
 * Return step 1 (structure.md §3.1, F9): locks the header row so the status
 * gate below is evaluated on committed data, never a pool pre-read (consult
 * finding #9 — the loser of a concurrent double-submit must see the
 * committed `Returned` row and 409, not restamp timestamps). Returns
 * undefined when no such rental exists.
 */
export async function loadForReturn(executor, id) {
  const [rows] = await executor.query(
    `SELECT rental_id, status, actual_return_date, expected_return_date
       FROM Rentals
      WHERE rental_id = ?
      FOR UPDATE`,
    [id]
  );
  return rows[0];
}

/**
 * Return step 4: flips the header to Returned and stamps the shared
 * timestamp once. Always `Returned`, never left `Overdue` (D5) — the
 * gate above already confirmed the row was Active/Overdue and not yet
 * returned.
 */
export async function markReturned(executor, id) {
  await executor.query(
    `UPDATE Rentals
        SET actual_return_date = NOW(), status = 'Returned'
      WHERE rental_id = ?`,
    [id]
  );
}

/**
 * Return step 5: copies the header's just-persisted `actual_return_date`
 * onto one line via a JOIN, instead of a second `NOW()` (consult BLOCKER
 * #1 — two separate NOW() calls can straddle a second boundary on
 * DATETIME(0) columns and silently violate D6's "one shared timestamp"
 * rule). One call per line, called by the caller in a loop.
 */
export async function stampLineReturn(executor, rentalItemId, condition) {
  await executor.query(
    `UPDATE Rental_Items ri
       JOIN Rentals r ON r.rental_id = ri.rental_id
        SET ri.returned_at = r.actual_return_date, ri.return_condition = ?
      WHERE ri.rental_item_id = ?`,
    [condition, rentalItemId]
  );
}

/**
 * Return step 7: conditional `INSERT ... SELECT` — zero rows on an
 * on-time/same-day return by construction (the `DATEDIFF >= 1` filter),
 * so `chk_penalty_days` can never fire and roll the return back (consult
 * finding #3). The rate is read via the same singleton `ORDER BY
 * setting_id LIMIT 1` scalar subquery as db/settings.js, so a mis-seeded
 * two-row Settings table can't double-insert via a bare CROSS JOIN.
 * `penalty_amount` is a STORED generated column — never named here
 * (ADR-0007, errno 3105 if it ever is).
 */
export async function insertLatePenalty(executor, rentalId) {
  await executor.query(
    `INSERT INTO Late_Penalties (rental_id, days_overdue, daily_penalty_rate)
     SELECT r.rental_id,
            DATEDIFF(DATE(r.actual_return_date), r.expected_return_date),
            (SELECT s.daily_penalty_rate FROM Settings s ORDER BY s.setting_id LIMIT 1)
       FROM Rentals r
      WHERE r.rental_id = ?
        AND DATEDIFF(DATE(r.actual_return_date), r.expected_return_date) >= 1`,
    [rentalId]
  );
}

export default {
  markOverdue,
  list,
  count,
  listDueToday,
  listOverdue,
  summaryByStatus,
  settlementTotals,
  maxDaysOverdue,
  completedThisMonth,
  getById,
  listItems,
  getDeposit,
  getPenalty,
  listForCustomer,
  listForInventory,
  create,
  insertItem,
  setTotal,
  getCheckoutResult,
  loadForReturn,
  markReturned,
  stampLineReturn,
  insertLatePenalty,
};
