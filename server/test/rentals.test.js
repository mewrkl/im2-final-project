import 'dotenv/config';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import app from '../src/app.js';
import pool from '../src/db/pool.js';
import * as rentalsDb from '../src/db/rentals.js';
import sessionStore from '../src/shared/sessionStore.js';

let agent;

beforeAll(async () => {
  agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ username: 'admin', password: 'admin123' });
  expect(res.status).toBe(200);
});

// Lazy-flip proof rows — inserted directly via the pool, FK-valid
// against seeded customer 1 / staff 1. The `chk_rentals_expected` CHECK
// requires expected_return_date >= DATE(rental_date), so both dates are
// backdated well into the past.
const insertedRentalIds = [];

// Checkout (F8) writes real Rentals/Rental_Items/Deposits rows and flips
// Inventory.availability — tracked here so afterAll can undo both without
// requiring a reseed between test files.
const checkoutRentalIds = [];
const consumedUnitIds = [];

// Formats today + `offsetDays` as YYYY-MM-DD on the LOCAL calendar. This
// must agree with the DB server's local clock, since checkout compares it
// against MySQL's CURDATE()/NOW() (both local-time functions) — building it
// on the UTC calendar instead runs a day behind local time for part of the
// day (e.g. the whole 00:00-08:00 window in the Philippines, UTC+8), which
// intermittently fails both the total-amount and the same-day-minimum
// checkout assertions below.
function isoDate(offsetDays) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

afterAll(async () => {
  // The "seed rental 2" return test (below) mutates a seeded row in place
  // rather than a test-created one, so it isn't covered by the
  // checkoutRentalIds/consumedUnitIds tracking above — restore it to its
  // exact seed.sql state (rental_id 2, lines 2+3, units 2+5) here so the
  // suite is idempotent run-to-run without a reseed in between.
  await pool.query('DELETE FROM Late_Penalties WHERE rental_id = 2');
  await pool.query(
    `UPDATE Rentals SET status = 'Overdue', actual_return_date = NULL WHERE rental_id = 2`
  );
  await pool.query(
    `UPDATE Rental_Items SET returned_at = NULL, return_condition = NULL WHERE rental_item_id IN (2, 3)`
  );
  await pool.query(
    `UPDATE Inventory SET availability = 'Rented Out' WHERE inventory_id IN (2, 5)`
  );

  if (checkoutRentalIds.length > 0) {
    // Late_Penalties and Deposits both carry ON DELETE RESTRICT (protect the
    // financial record) — both must be cleared before their Rentals row.
    await pool.query('DELETE FROM Late_Penalties WHERE rental_id IN (?)', [checkoutRentalIds]);
    await pool.query('DELETE FROM Deposits WHERE rental_id IN (?)', [checkoutRentalIds]);
    await pool.query('DELETE FROM Rentals WHERE rental_id IN (?)', [checkoutRentalIds]);
  }
  if (consumedUnitIds.length > 0) {
    await pool.query("UPDATE Inventory SET availability = 'Available' WHERE inventory_id IN (?)", [
      consumedUnitIds,
    ]);
  }
  if (insertedRentalIds.length > 0) {
    await pool.query('DELETE FROM Rentals WHERE rental_id IN (?)', [insertedRentalIds]);
  }
  await sessionStore.close();
  await pool.end();
});

/** Checks out fresh unit(s) as the logged-in agent; tracks ids for afterAll cleanup. Returns the 201 body. */
async function checkoutFresh(inventoryIds, offsetDays = 3) {
  const res = await agent.post('/api/rentals').send({
    customer_id: 1,
    items: inventoryIds.map((inventory_id) => ({ inventory_id })),
    expected_return_date: isoDate(offsetDays),
    deposit_method: 'Cash',
  });
  expect(res.status).toBe(201);
  checkoutRentalIds.push(res.body.rental_id);
  consumedUnitIds.push(...inventoryIds);
  return res.body;
}

describe('rentals endpoints require auth', () => {
  it('401 without a session on all five endpoints', async () => {
    const noSession = request(app);
    const results = await Promise.all([
      noSession.get('/api/rentals'),
      noSession.get('/api/rentals/overdue'),
      noSession.get('/api/rentals/summary'),
      noSession.get('/api/rentals/1'),
      noSession.get('/api/customers/1/rentals'),
      noSession.get('/api/inventory/1/history'),
    ]);
    for (const res of results) {
      expect(res.status).toBe(401);
    }
  });

  it('POST /api/rentals -> 401 without a session', async () => {
    const res = await request(app)
      .post('/api/rentals')
      .send({ customer_id: 1, items: [{ inventory_id: 3 }], expected_return_date: isoDate(3), deposit_method: 'Cash' });
    expect(res.status).toBe(401);
  });
});

describe('GET /api/rentals', () => {
  it('returns the paginated shape: seeded rentals with customer_name, item_count, total_amount; newest first on the page', async () => {
    const res = await agent.get('/api/rentals?pageSize=100');
    expect(res.status).toBe(200);
    expect(res.body.page).toBe(1);
    expect(res.body.pageSize).toBe(100);
    expect(typeof res.body.total).toBe('number');
    expect(res.body.rows.length).toBeGreaterThanOrEqual(7);

    const rental2 = res.body.rows.find((r) => r.rental_id === 2);
    expect(rental2).toBeTruthy();
    expect(rental2.customer_name).toBe('Mark Villanueva');
    expect(rental2.item_count).toBe(2);
    expect(rental2.total_amount).toBe('12950.00');

    const dates = res.body.rows.map((r) => r.rental_date);
    const sorted = [...dates].sort().reverse();
    expect(dates).toEqual(sorted);
  });

  it('?status=Returned -> only Returned rows; ?status=Bogus -> 400; ?customer=2 -> rentals 2 and 7 present, every row customer 2', async () => {
    const returned = await agent.get('/api/rentals?status=Returned');
    expect(returned.status).toBe(200);
    expect(returned.body.rows.length).toBeGreaterThan(0);
    expect(returned.body.rows.every((r) => r.status === 'Returned')).toBe(true);

    const bogus = await agent.get('/api/rentals?status=Bogus');
    expect(bogus.status).toBe(400);

    // Presence by id, not an exact list — vitest runs test files in
    // parallel against the same live DB, and other files' checkout
    // fixtures could in principle add rentals; scoping to customer 2 and
    // asserting every row matches survives that regardless of count.
    const byCustomer = await agent.get('/api/rentals?customer=2&pageSize=100');
    expect(byCustomer.status).toBe(200);
    expect(byCustomer.body.rows.every((r) => r.customer_id === 2)).toBe(true);
    const ids = byCustomer.body.rows.map((r) => r.rental_id);
    expect(ids).toContain(2);
    expect(ids).toContain(7);
  });

  it('?condition= filters to rentals with a matching returned item; bogus -> 400', async () => {
    // Seeded returned lines: Damaged on rentals 5 and 21, Lost on rentals 6
    // and 22 (db/seed.sql). Presence-by-id, not an exact list — other suites
    // run against the same live DB in parallel.
    const damaged = await agent.get('/api/rentals?condition=Damaged&pageSize=100');
    expect(damaged.status).toBe(200);
    const damagedIds = damaged.body.rows.map((r) => r.rental_id);
    expect(damagedIds).toContain(5);
    expect(damagedIds).toContain(21);
    // A Lost-only rental must not appear under Damaged.
    expect(damagedIds).not.toContain(6);

    const lost = await agent.get('/api/rentals?condition=Lost&pageSize=100');
    expect(lost.status).toBe(200);
    const lostIds = lost.body.rows.map((r) => r.rental_id);
    expect(lostIds).toContain(6);
    expect(lostIds).toContain(22);

    // total must count the same filtered set the rows come from (count() and
    // list() share the WHERE builder) — a returned page can't exceed its total.
    expect(damaged.body.total).toBeGreaterThanOrEqual(2);
    expect(damaged.body.rows.length).toBeLessThanOrEqual(damaged.body.total);

    const bogus = await agent.get('/api/rentals?condition=Scratched');
    expect(bogus.status).toBe(400);
  });

  it('?page=&pageSize= paginates: shape, slice size, and page-2 differs from page-1; pageSize clamps, junk page -> 400', async () => {
    const res = await agent.get('/api/rentals?page=1&pageSize=2');
    expect(res.status).toBe(200);
    expect(res.body.rows.length).toBe(2);

    // Page 1 and page 2 are two requests against an UNSCOPED list, and six
    // other suites create rentals concurrently (docs/notes/parallel-tests-no-
    // global-assertions.md). A rental inserted between the two calls shifts
    // the window by one, which can legitimately push a page-1 row onto page 2
    // — the comparison is only meaningful if the list did not move underneath
    // it, so re-read both together and require the totals to agree.
    let firstPage = res.body;
    let page2 = await agent.get('/api/rentals?page=2&pageSize=2');
    if (page2.body.total !== firstPage.total) {
      firstPage = (await agent.get('/api/rentals?page=1&pageSize=2')).body;
      page2 = await agent.get('/api/rentals?page=2&pageSize=2');
    }
    if (page2.body.total === firstPage.total) {
      expect(page2.body.rows[0].rental_id).not.toBe(firstPage.rows[0].rental_id);
    }

    const clamped = await agent.get('/api/rentals?pageSize=99999');
    expect(clamped.body.pageSize).toBe(100);

    const junk = await agent.get('/api/rentals?page=-1');
    expect(junk.status).toBe(400);
  });

  it('?search= prefix-matches customer name and the rental #; every row matches, misses return an empty page', async () => {
    // Seeded rental 2 belongs to Mark Villanueva — presence-by-id, per the
    // parallel-suite rule, since other files' checkout fixtures can add
    // rentals for other customers concurrently.
    const byName = await agent.get('/api/rentals?search=Mark Villan&pageSize=100');
    expect(byName.status).toBe(200);
    expect(byName.body.rows.some((r) => r.rental_id === 2)).toBe(true);
    expect(byName.body.rows.every((r) => r.customer_name.toLowerCase().startsWith('mark villan'))).toBe(true);

    const byRentalNumber = await agent.get('/api/rentals?search=2');
    expect(byRentalNumber.status).toBe(200);
    expect(byRentalNumber.body.rows.some((r) => r.rental_id === 2)).toBe(true);

    const miss = await agent.get('/api/rentals?search=zzzNoSuchCustomerzzz');
    expect(miss.status).toBe(200);
    expect(miss.body.rows).toEqual([]);
    expect(miss.body.total).toBe(0);
  });

  it('?search= AND-combines with ?status=', async () => {
    const res = await agent.get('/api/rentals?search=Mark Villan&status=Overdue&pageSize=100');
    expect(res.status).toBe(200);
    expect(res.body.rows.every((r) => r.status === 'Overdue' && r.customer_name.toLowerCase().startsWith('mark villan'))).toBe(true);
  });
});

describe('GET /api/rentals?settlement=', () => {
  it('400 on an unknown settlement value, and 400 when combined with status', async () => {
    const unknown = await agent.get('/api/rentals?settlement=bogus');
    expect(unknown.status).toBe(400);
    expect(unknown.body.error).toContain('settlement');

    const combined = await agent.get('/api/rentals?status=Returned&settlement=completed');
    expect(combined.status).toBe(400);
    expect(combined.body.error).toContain('cannot be combined');
  });

  it('every settlement slice contains only closed (Returned) rentals, each row badged consistently with its slice', async () => {
    // `unsettled` is the SUPERSET slice (deposit Held OR balance
    // Outstanding), so its rows badge either 'unsettled' or the escalated
    // 'balance_owed' — the other two slices badge exactly themselves. The
    // per-row derived state is built from the same SQL fragments as the
    // filter, so it can never disagree beyond that.
    const allowedBadges = {
      unsettled: ['unsettled', 'balance_owed'],
      balance_owed: ['balance_owed'],
      completed: ['completed'],
    };
    for (const value of ['unsettled', 'balance_owed', 'completed']) {
      const res = await agent.get(`/api/rentals?settlement=${value}&pageSize=100`);
      expect(res.status).toBe(200);
      expect(res.body.rows.every((r) => r.status === 'Returned')).toBe(true);
      expect(res.body.rows.every((r) => allowedBadges[value].includes(r.settlement_state))).toBe(true);
    }
  });

  // ADR-0033 reversed ADR-0029: these are disjoint siblings now, not a
  // superset and its escalation. The inverse of the assertion this test
  // used to make.
  it('unsettled and balance_owed are disjoint: no rental appears in both', async () => {
    const balanceOwed = await agent.get('/api/rentals?settlement=balance_owed&pageSize=100');
    const unsettled = await agent.get('/api/rentals?settlement=unsettled&pageSize=100');
    expect(balanceOwed.status).toBe(200);
    expect(unsettled.status).toBe(200);
    // Both slices must be non-empty or this proves nothing — the seed
    // guarantees Held and Outstanding rows exist.
    expect(balanceOwed.body.rows.length).toBeGreaterThan(0);
    expect(unsettled.body.rows.length).toBeGreaterThan(0);

    const unsettledIds = new Set(unsettled.body.rows.map((r) => r.rental_id));
    for (const row of balanceOwed.body.rows) {
      expect(unsettledIds.has(row.rental_id)).toBe(false);
    }
  });

  it('penalty_pending is a subset of unsettled, and every row in it has an undecided penalty', async () => {
    const penaltyPending = await agent.get('/api/rentals?settlement=penalty_pending&pageSize=100');
    const unsettled = await agent.get('/api/rentals?settlement=unsettled&pageSize=100');
    expect(penaltyPending.status).toBe(200);
    expect(penaltyPending.body.rows.length).toBeGreaterThan(0);

    // Deliberately NOT a sibling slice — it is the subset of unsettled that
    // is blocked on a penalty decision rather than on the money, which is
    // why it has no pill on the page and must never be summed with the rest.
    const unsettledIds = new Set(unsettled.body.rows.map((r) => r.rental_id));
    for (const row of penaltyPending.body.rows) {
      expect(unsettledIds.has(row.rental_id)).toBe(true);
    }

    const ids = penaltyPending.body.rows.map((r) => r.rental_id);
    const [pending] = await pool.query(
      `SELECT DISTINCT rental_id FROM Late_Penalties WHERE status = 'Pending' AND rental_id IN (?)`,
      [ids]
    );
    expect(new Set(pending.map((p) => p.rental_id))).toEqual(new Set(ids));
  });

  it('non-closed rows carry a NULL settlement_state', async () => {
    const res = await agent.get('/api/rentals?status=Active&pageSize=100');
    expect(res.status).toBe(200);
    expect(res.body.rows.length).toBeGreaterThan(0);
    expect(res.body.rows.every((r) => r.settlement_state === null)).toBe(true);
  });

  it('a freshly returned rental with its deposit still Held is unsettled — and in no other slice', async () => {
    const checkout = await checkoutFresh([39], 3);
    const [lineRows] = await pool.query('SELECT rental_item_id FROM Rental_Items WHERE rental_id = ?', [
      checkout.rental_id,
    ]);
    const returned = await agent.post(`/api/rentals/${checkout.rental_id}/return`).send({
      items: [{ rental_item_id: lineRows[0].rental_item_id, return_condition: 'Good' }],
    });
    expect(returned.status).toBe(200);

    // Presence-by-id (parallel-suite rule) with a big page.
    const unsettled = await agent.get('/api/rentals?settlement=unsettled&pageSize=100');
    expect(unsettled.body.rows.some((r) => r.rental_id === checkout.rental_id)).toBe(true);

    const balanceOwed = await agent.get('/api/rentals?settlement=balance_owed&pageSize=100');
    expect(balanceOwed.body.rows.some((r) => r.rental_id === checkout.rental_id)).toBe(false);

    const completed = await agent.get('/api/rentals?settlement=completed&pageSize=100');
    expect(completed.body.rows.some((r) => r.rental_id === checkout.rental_id)).toBe(false);
  });

  it('GET /api/rentals/summary ships every status and settlement slice with the right shapes', async () => {
    const res = await agent.get('/api/rentals/summary');
    expect(res.status).toBe(200);

    expect(res.body.by_status.map((row) => row.status)).toEqual(['Active', 'Returned', 'Overdue']);
    for (const row of res.body.by_status) {
      expect(typeof row.count).toBe('number');
      expect(typeof row.total_amount).toBe('string');
    }

    expect(res.body.settlement.map((row) => row.key)).toEqual(['unsettled', 'balance_owed', 'completed']);
    expect(typeof res.body.settlement[0].held_total).toBe('string');
    expect(typeof res.body.settlement[1].outstanding_total).toBe('string');
    expect(typeof res.body.settlement[2].this_month).toBe('number');
    // ADR-0033: unsettled and balance_owed are disjoint siblings, so there
    // is no ordering between their counts to assert — only that the three
    // slices are each independently reported.
    for (const row of res.body.settlement) {
      expect(typeof row.count).toBe('number');
    }

    if (res.body.max_days_overdue !== null) {
      expect(typeof res.body.max_days_overdue).toBe('number');
    }
    // The 30-day intake trend left the payload with its chart (management
    // pages route into tables; trends live on Dashboard/Reports).
    expect(res.body).not.toHaveProperty('started_30d');
  });

  it('the summary status count and the filtered list count come from the same table state (snapshot-equal)', async () => {
    // Every remaining status churns under the parallel suites (checkouts
    // create Active, returns create Returned), so endpoint-vs-endpoint
    // equality would race. Compare the two db functions the endpoints are
    // built on inside ONE REPEATABLE READ transaction instead — same
    // snapshot, so equality is exact, and it is precisely the
    // "summaryByStatus equals count({status})" claim the card relies on.
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const summaryRows = await rentalsDb.summaryByStatus(conn);
      for (const status of ['Active', 'Returned', 'Overdue']) {
        const summaryCount = summaryRows.find((row) => row.status === status)?.count ?? 0;
        const listCount = await rentalsDb.count(conn, { status });
        expect(summaryCount).toBe(listCount);
      }
      await conn.rollback();
    } finally {
      conn.release();
    }
  });

  it('the summary runs the lazy flip first — an Active past-due row reads back Overdue after one summary call', async () => {
    const [inserted] = await pool.query(
      `INSERT INTO Rentals (customer_id, staff_id, rental_date, expected_return_date, actual_return_date, status, total_amount, notes)
       VALUES (1, 1, DATE_SUB(CURDATE(), INTERVAL 10 DAY), DATE_SUB(CURDATE(), INTERVAL 3 DAY), NULL, 'Active', 0.00, 'summary flip proof')`
    );
    insertedRentalIds.push(inserted.insertId);

    const res = await agent.get('/api/rentals/summary');
    expect(res.status).toBe(200);

    const [rows] = await pool.query('SELECT status FROM Rentals WHERE rental_id = ?', [inserted.insertId]);
    expect(rows[0].status).toBe('Overdue');
  });

  it('unsettled + balance_owed + completed partition the closed rentals exactly (single consistent snapshot)', async () => {
    // All counts inside one REPEATABLE READ transaction: the first read
    // pins an InnoDB snapshot, so a concurrent suite committing a return
    // between the counts cannot skew the equality. Read-only — rolled
    // back, and markOverdue is deliberately not involved (the partition is
    // defined over closed rentals; the Active/Overdue flip can't move a
    // row in or out of it).
    //
    // ADR-0033 made these three DISJOINT, so all three now sum to Returned
    // — previously unsettled swallowed balance_owed and only two terms were
    // summable. This is the assertion that would fail if anyone restored
    // the superset predicate.
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const unsettled = await rentalsDb.count(conn, { settlement: 'unsettled' });
      const balanceOwed = await rentalsDb.count(conn, { settlement: 'balance_owed' });
      const completed = await rentalsDb.count(conn, { settlement: 'completed' });
      const returned = await rentalsDb.count(conn, { status: 'Returned' });
      expect(unsettled + balanceOwed + completed).toBe(returned);

      // penalty_pending is a SUBSET of unsettled, deliberately excluded from
      // the partition above — it must never be added to that sum.
      const penaltyPending = await rentalsDb.count(conn, { settlement: 'penalty_pending' });
      expect(penaltyPending).toBeLessThanOrEqual(unsettled);
      await conn.rollback();
    } finally {
      conn.release();
    }
  });
});

describe('GET /api/rentals/overdue', () => {
  it('returns the paginated shape and includes seeded rental 2 with days_overdue >= 1; every row is Overdue', async () => {
    const res = await agent.get('/api/rentals/overdue?pageSize=100');
    expect(res.status).toBe(200);
    expect(res.body.page).toBe(1);
    expect(res.body.pageSize).toBe(100);
    expect(typeof res.body.total).toBe('number');

    const rental2 = res.body.rows.find((r) => r.rental_id === 2);
    expect(rental2).toBeTruthy();
    expect(rental2.days_overdue).toBeGreaterThanOrEqual(1);

    expect(res.body.rows.every((r) => r.status === 'Overdue')).toBe(true);
  });

  it('?page=&pageSize= paginates the overdue queue the same way /api/rentals does; junk page -> 400', async () => {
    const res = await agent.get('/api/rentals/overdue?page=1&pageSize=1');
    expect(res.status).toBe(200);
    expect(res.body.rows.length).toBeLessThanOrEqual(1);
    expect(res.body.pageSize).toBe(1);

    const junk = await agent.get('/api/rentals/overdue?page=0');
    expect(junk.status).toBe(400);
  });

  it('?search= filters the overdue queue the same way /api/rentals does; every row still Overdue, misses return an empty page', async () => {
    // Seeded rental 2 (Overdue, Mark Villanueva) — presence-by-id, per the
    // parallel-suite rule, since other files' fixtures can add overdue
    // rentals for other customers concurrently.
    const byName = await agent.get('/api/rentals/overdue?search=Mark Villan&pageSize=100');
    expect(byName.status).toBe(200);
    expect(byName.body.rows.some((r) => r.rental_id === 2)).toBe(true);
    expect(
      byName.body.rows.every((r) => r.status === 'Overdue' && r.customer_name.toLowerCase().startsWith('mark villan'))
    ).toBe(true);

    const byRentalNumber = await agent.get('/api/rentals/overdue?search=2');
    expect(byRentalNumber.status).toBe(200);
    expect(byRentalNumber.body.rows.some((r) => r.rental_id === 2)).toBe(true);

    const miss = await agent.get('/api/rentals/overdue?search=zzzNoSuchCustomerzzz');
    expect(miss.status).toBe(200);
    expect(miss.body.rows).toEqual([]);
    expect(miss.body.total).toBe(0);
  });
});

describe('lazy-flip proof', () => {
  it('an Active + past-due row flips to Overdue on the next read; seeded Returned rental 4 never regresses', async () => {
    const [activeResult] = await pool.query(
      `INSERT INTO Rentals (customer_id, staff_id, rental_date, expected_return_date, actual_return_date, status, total_amount, notes)
       VALUES (1, 1, '2020-01-01 09:00:00', '2020-01-05', NULL, 'Active', 100.00, 'lazy-flip test row')`
    );
    insertedRentalIds.push(activeResult.insertId);

    // These 2020-dated rows sort to the end of the list — pageSize=100 so
    // pagination's default 20-row page can't push them off the response.
    const res = await agent.get('/api/rentals?pageSize=100');
    expect(res.status).toBe(200);

    const byId = Object.fromEntries(res.body.rows.map((r) => [r.rental_id, r]));
    expect(byId[activeResult.insertId].status).toBe('Overdue');
    expect(byId[4].status).toBe('Returned');
  });
});

describe('GET /api/rentals/:id', () => {
  it('seeded returned-late rental 4 -> items, deposit, penalty snapshots; 404/400 cases', async () => {
    const res = await agent.get('/api/rentals/4');
    expect(res.status).toBe(200);
    expect(res.body.items.length).toBe(1);
    expect(res.body.items[0].daily_rate).toBe('450.00');
    expect(res.body.items[0].line_subtotal).toBe('2250.00');

    expect(res.body.deposit.status).toBe('Partial Refund');
    expect(res.body.deposit.refund_amount).toBe('6268.80');

    expect(res.body.penalty.status).toBe('Resolved');
    expect(res.body.penalty.days_overdue).toBe(3);
    expect(res.body.penalty.penalty_amount).toBe('450.00');
    expect(res.body.penalty.resolution_method).toBe('Deposit Deduction');

    const notFound = await agent.get('/api/rentals/999999');
    expect(notFound.status).toBe(404);

    const badId = await agent.get('/api/rentals/abc');
    expect(badId.status).toBe(400);
  });
});

describe('GET /api/customers/:id/rentals', () => {
  it('customer 2 -> rentals 2 and 7 present, every row customer 2; missing customer -> 404', async () => {
    // Presence by id, not an exact length — same parallel-suite reasoning
    // as the ?customer=2 case above.
    const res = await agent.get('/api/customers/2/rentals');
    expect(res.status).toBe(200);
    expect(res.body.every((r) => r.customer_id === 2)).toBe(true);
    const ids = res.body.map((r) => r.rental_id);
    expect(ids).toContain(2);
    expect(ids).toContain(7);

    const notFound = await agent.get('/api/customers/9999/rentals');
    expect(notFound.status).toBe(404);
  });
});

describe('GET /api/inventory/:id/history', () => {
  it('unit 2 -> includes rental 2 line with snapshots; missing unit -> 404', async () => {
    const res = await agent.get('/api/inventory/2/history');
    expect(res.status).toBe(200);
    const line = res.body.find((r) => r.rental_id === 2);
    expect(line).toBeTruthy();
    expect(line.daily_rate).toBe('1100.00');
    expect(line.line_subtotal).toBe('7700.00');

    const notFound = await agent.get('/api/inventory/9999/history');
    expect(notFound.status).toBe(404);
  });
});

describe('POST /api/rentals (checkout)', () => {
  it('happy path, multi-item -> 201 with rental_id/total_amount/deposit_id/deposit_amount; DB matches D7/D8', async () => {
    const res = await agent.post('/api/rentals').send({
      customer_id: 1,
      items: [{ inventory_id: 3, checkout_condition: 'Good' }, { inventory_id: 4 }],
      expected_return_date: isoDate(3),
      deposit_method: 'Cash',
    });

    expect(res.status).toBe(201);
    checkoutRentalIds.push(res.body.rental_id);
    consumedUnitIds.push(3, 4);

    expect(res.body.rental_id).toBeTruthy();
    expect(res.body.status).toBe('Active');
    expect(res.body.total_amount).toBe('5100.00'); // (1000*3) + (700*3)
    expect(res.body.deposit_id).toBeTruthy();
    expect(res.body.deposit_amount).toBe('33909.76'); // unit 3: 181900*10% + unit 4: 130998*12%

    const [rentalRows] = await pool.query('SELECT * FROM Rentals WHERE rental_id = ?', [res.body.rental_id]);
    expect(rentalRows[0].status).toBe('Active');
    expect(rentalRows[0].staff_id).toBe(1); // admin, the logged-in session user

    const [itemRows] = await pool.query(
      'SELECT * FROM Rental_Items WHERE rental_id = ? ORDER BY inventory_id',
      [res.body.rental_id]
    );
    expect(itemRows).toHaveLength(2);
    expect(itemRows[0].daily_rate).toBe('1000.00');
    expect(itemRows[0].line_subtotal).toBe('3000.00');
    expect(itemRows[1].daily_rate).toBe('700.00');
    expect(itemRows[1].line_subtotal).toBe('2100.00');

    const [depositRows] = await pool.query('SELECT * FROM Deposits WHERE rental_id = ?', [res.body.rental_id]);
    expect(depositRows[0].status).toBe('Held');
    expect(depositRows[0].collection_method).toBe('Cash');
    expect(depositRows[0].amount).toBe('33909.76');

    const [unitRows] = await pool.query('SELECT inventory_id, availability FROM Inventory WHERE inventory_id IN (3, 4)');
    expect(unitRows.every((r) => r.availability === 'Rented Out')).toBe(true);
  });

  it('same-day minimum (A6): expected_return_date = today -> 201, line_subtotal = 1 x daily_rate', async () => {
    const res = await agent.post('/api/rentals').send({
      customer_id: 1,
      items: [{ inventory_id: 6 }],
      expected_return_date: isoDate(0),
      deposit_method: 'GCash',
      reference_no: 'GCASH-TEST-0006',
    });

    expect(res.status).toBe(201);
    checkoutRentalIds.push(res.body.rental_id);
    consumedUnitIds.push(6);

    const [itemRows] = await pool.query('SELECT * FROM Rental_Items WHERE rental_id = ?', [res.body.rental_id]);
    expect(itemRows[0].daily_rate).toBe('450.00');
    expect(itemRows[0].line_subtotal).toBe('450.00');
  });

  it('deposit override (D7): override amount (!= computed sum) is what lands in Deposits.amount', async () => {
    const res = await agent.post('/api/rentals').send({
      customer_id: 1,
      items: [{ inventory_id: 7 }],
      expected_return_date: isoDate(2),
      deposit_method: 'Cash',
      deposit_override: 9999.0,
    });

    expect(res.status).toBe(201);
    checkoutRentalIds.push(res.body.rental_id);
    consumedUnitIds.push(7);
    expect(res.body.deposit_amount).toBe('9999.00');

    const [depositRows] = await pool.query('SELECT amount FROM Deposits WHERE rental_id = ?', [res.body.rental_id]);
    expect(depositRows[0].amount).toBe('9999.00');
  });

  it('override of 0 -> deposit amount is exactly 0.00, not the computed sum', async () => {
    const res = await agent.post('/api/rentals').send({
      customer_id: 1,
      items: [{ inventory_id: 12 }],
      expected_return_date: isoDate(1),
      deposit_method: 'Cash',
      deposit_override: 0,
    });

    expect(res.status).toBe(201);
    checkoutRentalIds.push(res.body.rental_id);
    consumedUnitIds.push(12);
    expect(res.body.deposit_amount).toBe('0.00');
  });

  it('double-booking, sequential: seeded Rented Out unit -> 409, nothing written', async () => {
    // Scoped to the contested unit (a join through Rental_Items), not a
    // bare `COUNT(*) FROM Rentals` — vitest runs test files in parallel
    // against the same live DB, so a global count races against whatever
    // other files are checking out in the same window. Unit 1 is only ever
    // touched by seed rental 1 and this test.
    const [[before]] = await pool.query(
      `SELECT COUNT(*) AS n FROM Rentals r JOIN Rental_Items ri ON ri.rental_id = r.rental_id WHERE ri.inventory_id = 1`
    );

    const res = await agent.post('/api/rentals').send({
      customer_id: 1,
      items: [{ inventory_id: 1 }], // seeded Rented Out (rental 1)
      expected_return_date: isoDate(3),
      deposit_method: 'Cash',
    });

    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/CN-R6M2-001/);

    const [[after]] = await pool.query(
      `SELECT COUNT(*) AS n FROM Rentals r JOIN Rental_Items ri ON ri.rental_id = r.rental_id WHERE ri.inventory_id = 1`
    );
    expect(after.n).toBe(before.n);

    const [unitRows] = await pool.query('SELECT availability FROM Inventory WHERE inventory_id = 1');
    expect(unitRows[0].availability).toBe('Rented Out');
  });

  it('double-booking, concurrent: two simultaneous checkouts of the same Available unit -> exactly one 201 and one 409', async () => {
    // Scoped to the contested unit (a join through Rental_Items), not a
    // bare `COUNT(*) FROM Rentals` — vitest runs test files in parallel
    // against the same live DB, so a global count races against whatever
    // other files are checking out in the same window. Unit 8 is only ever
    // touched by this test, so this count is immune to that.
    const [[before]] = await pool.query(
      `SELECT COUNT(*) AS n FROM Rentals r JOIN Rental_Items ri ON ri.rental_id = r.rental_id WHERE ri.inventory_id = 8`
    );

    const payload = {
      customer_id: 1,
      items: [{ inventory_id: 8 }],
      expected_return_date: isoDate(2),
      deposit_method: 'Cash',
    };

    const [resA, resB] = await Promise.all([
      agent.post('/api/rentals').send(payload),
      agent.post('/api/rentals').send(payload),
    ]);

    const winner = resA.status === 201 ? resA : resB;
    if (winner.body?.rental_id) {
      checkoutRentalIds.push(winner.body.rental_id);
    }
    consumedUnitIds.push(8);

    const statuses = [resA.status, resB.status].sort();
    expect(statuses).toEqual([201, 409]);

    const [itemRows] = await pool.query('SELECT rental_id FROM Rental_Items WHERE inventory_id = 8');
    expect(itemRows).toHaveLength(1);
    expect(itemRows[0].rental_id).toBe(winner.body.rental_id);

    const [[after]] = await pool.query(
      `SELECT COUNT(*) AS n FROM Rentals r JOIN Rental_Items ri ON ri.rental_id = r.rental_id WHERE ri.inventory_id = 8`
    );
    expect(after.n).toBe(before.n + 1); // only the winner wrote a rental for the contested unit

    const [depositRows] = await pool.query('SELECT deposit_id FROM Deposits WHERE rental_id = ?', [
      winner.body.rental_id,
    ]);
    expect(depositRows).toHaveLength(1); // the loser wrote no orphan deposit either
  });

  it('inactive customer (D10) -> 422, nothing written', async () => {
    // Scoped to the contested unit, same reasoning as the concurrent
    // double-booking test above — unit 10 is only ever touched here.
    const [[before]] = await pool.query(
      `SELECT COUNT(*) AS n FROM Rentals r JOIN Rental_Items ri ON ri.rental_id = r.rental_id WHERE ri.inventory_id = 10`
    );

    const res = await agent.post('/api/rentals').send({
      customer_id: 6, // seeded inactive (Ramon Aquino)
      items: [{ inventory_id: 10 }],
      expected_return_date: isoDate(2),
      deposit_method: 'Cash',
    });

    expect(res.status).toBe(422);

    const [[after]] = await pool.query(
      `SELECT COUNT(*) AS n FROM Rentals r JOIN Rental_Items ri ON ri.rental_id = r.rental_id WHERE ri.inventory_id = 10`
    );
    expect(after.n).toBe(before.n);

    const [unitRows] = await pool.query('SELECT availability FROM Inventory WHERE inventory_id = 10');
    expect(unitRows[0].availability).toBe('Available');
  });

  describe('validation -> 400 (and 404/422 for unknown ids)', () => {
    const basePayload = () => ({
      customer_id: 1,
      items: [{ inventory_id: 14 }],
      expected_return_date: isoDate(3),
      deposit_method: 'Cash',
    });

    it('empty items array -> 400', async () => {
      const res = await agent.post('/api/rentals').send({ ...basePayload(), items: [] });
      expect(res.status).toBe(400);
    });

    it('duplicate inventory_ids -> 400', async () => {
      const res = await agent
        .post('/api/rentals')
        .send({ ...basePayload(), items: [{ inventory_id: 14 }, { inventory_id: 14 }] });
      expect(res.status).toBe(400);
    });

    it('missing date -> 400', async () => {
      const { expected_return_date, ...rest } = basePayload();
      const res = await agent.post('/api/rentals').send(rest);
      expect(res.status).toBe(400);
    });

    it('bad date format -> 400', async () => {
      const res = await agent.post('/api/rentals').send({ ...basePayload(), expected_return_date: '07/10/2026' });
      expect(res.status).toBe(400);
    });

    it('past date -> 400', async () => {
      const res = await agent.post('/api/rentals').send({ ...basePayload(), expected_return_date: isoDate(-1) });
      expect(res.status).toBe(400);
    });

    it('date more than 1 year out -> 400', async () => {
      const res = await agent.post('/api/rentals').send({ ...basePayload(), expected_return_date: isoDate(400) });
      expect(res.status).toBe(400);
    });

    it('missing deposit_method -> 400', async () => {
      const { deposit_method, ...rest } = basePayload();
      const res = await agent.post('/api/rentals').send(rest);
      expect(res.status).toBe(400);
    });

    it('invalid deposit_method -> 400', async () => {
      const res = await agent.post('/api/rentals').send({ ...basePayload(), deposit_method: 'Bitcoin' });
      expect(res.status).toBe(400);
    });

    it('negative deposit_override -> 400', async () => {
      const res = await agent.post('/api/rentals').send({ ...basePayload(), deposit_override: -1 });
      expect(res.status).toBe(400);
    });

    it('unknown inventory_id -> 404', async () => {
      const res = await agent.post('/api/rentals').send({ ...basePayload(), items: [{ inventory_id: 999999 }] });
      expect(res.status).toBe(404);
    });

    it('unknown customer_id -> 422', async () => {
      const res = await agent.post('/api/rentals').send({ ...basePayload(), customer_id: 999999 });
      expect(res.status).toBe(422);
    });
  });

  describe('deposit reference_no', () => {
    it('GCash + no reference_no -> 400', async () => {
      const res = await agent.post('/api/rentals').send({
        customer_id: 1,
        items: [{ inventory_id: 24 }],
        expected_return_date: isoDate(2),
        deposit_method: 'GCash',
      });
      expect(res.status).toBe(400);
    });

    it('GCash + reference_no -> 201, persisted, visible in a subsequent GET', async () => {
      const res = await agent.post('/api/rentals').send({
        customer_id: 1,
        items: [{ inventory_id: 24 }],
        expected_return_date: isoDate(2),
        deposit_method: 'GCash',
        reference_no: 'GCASH-CHK-0024',
      });
      expect(res.status).toBe(201);
      checkoutRentalIds.push(res.body.rental_id);
      consumedUnitIds.push(24);

      const getRes = await agent.get(`/api/rentals/${res.body.rental_id}`);
      expect(getRes.body.deposit.reference_no).toBe('GCASH-CHK-0024');
    });

    it('Cash + no reference_no -> 201 (optional field)', async () => {
      const res = await agent.post('/api/rentals').send({
        customer_id: 1,
        items: [{ inventory_id: 25 }],
        expected_return_date: isoDate(2),
        deposit_method: 'Cash',
      });
      expect(res.status).toBe(201);
      checkoutRentalIds.push(res.body.rental_id);
      consumedUnitIds.push(25);

      const [depositRows] = await pool.query('SELECT reference_no FROM Deposits WHERE rental_id = ?', [res.body.rental_id]);
      expect(depositRows[0].reference_no).toBeNull();
    });

    it('Cash + reference_no -> 201 (allowed too, not forbidden)', async () => {
      const res = await agent.post('/api/rentals').send({
        customer_id: 1,
        items: [{ inventory_id: 26 }],
        expected_return_date: isoDate(2),
        deposit_method: 'Cash',
        reference_no: 'CASH-RCPT-0026',
      });
      expect(res.status).toBe(201);
      checkoutRentalIds.push(res.body.rental_id);
      consumedUnitIds.push(26);

      const [depositRows] = await pool.query('SELECT reference_no FROM Deposits WHERE rental_id = ?', [res.body.rental_id]);
      expect(depositRows[0].reference_no).toBe('CASH-RCPT-0026');
    });

    it('reference_no over 50 chars -> 400 (GCash)', async () => {
      const res = await agent.post('/api/rentals').send({
        customer_id: 1,
        items: [{ inventory_id: 27 }],
        expected_return_date: isoDate(2),
        deposit_method: 'GCash',
        reference_no: 'X'.repeat(51),
      });
      expect(res.status).toBe(400);
    });

    it('reference_no over 50 chars -> 400 (Cash)', async () => {
      const res = await agent.post('/api/rentals').send({
        customer_id: 1,
        items: [{ inventory_id: 27 }],
        expected_return_date: isoDate(2),
        deposit_method: 'Cash',
        reference_no: 'X'.repeat(51),
      });
      expect(res.status).toBe(400);
    });
  });
});

describe('POST /api/rentals/:id/return (F9)', () => {
  it('401 without a session', async () => {
    const res = await request(app)
      .post('/api/rentals/1/return')
      .send({ items: [{ rental_item_id: 1, return_condition: 'Good' }] });
    expect(res.status).toBe(401);
  });

  it('happy path, on-time, multi-item: both lines byte-equal timestamps, Damaged maps to Available too, zero penalty rows, total_amount/deposit untouched', async () => {
    const checkout = await checkoutFresh([10, 11], 3);
    const [beforeDeposit] = await pool.query('SELECT amount FROM Deposits WHERE rental_id = ?', [checkout.rental_id]);

    const [lineRows] = await pool.query(
      'SELECT rental_item_id, inventory_id FROM Rental_Items WHERE rental_id = ? ORDER BY inventory_id',
      [checkout.rental_id]
    );
    expect(lineRows).toHaveLength(2);

    const res = await agent.post(`/api/rentals/${checkout.rental_id}/return`).send({
      items: [
        { rental_item_id: lineRows[0].rental_item_id, return_condition: 'Good' },
        { rental_item_id: lineRows[1].rental_item_id, return_condition: 'Damaged' },
      ],
    });

    expect(res.status).toBe(200);
    expect(res.body.rental_id).toBe(checkout.rental_id);
    expect(res.body.status).toBe('Returned');
    expect(res.body.actual_return_date).toBeTruthy();
    expect(res.body.penalty).toBeNull();

    const [rentalRows] = await pool.query('SELECT status, actual_return_date, total_amount FROM Rentals WHERE rental_id = ?', [
      checkout.rental_id,
    ]);
    expect(rentalRows[0].status).toBe('Returned');
    expect(rentalRows[0].actual_return_date).toBe(res.body.actual_return_date);
    expect(rentalRows[0].total_amount).toBe(checkout.total_amount); // frozen bill untouched (ADR-0007)

    const [returnedLines] = await pool.query(
      'SELECT returned_at, return_condition FROM Rental_Items WHERE rental_id = ? ORDER BY inventory_id',
      [checkout.rental_id]
    );
    expect(returnedLines).toHaveLength(2);
    // D6/consult finding #1: every line's returned_at is byte-identical to
    // each other and to the header's actual_return_date (JOIN-copy, no
    // second NOW()).
    expect(returnedLines[0].returned_at).toBe(rentalRows[0].actual_return_date);
    expect(returnedLines[1].returned_at).toBe(rentalRows[0].actual_return_date);
    expect(returnedLines[0].return_condition).toBe('Good');
    expect(returnedLines[1].return_condition).toBe('Damaged');

    const [unitRows] = await pool.query('SELECT inventory_id, availability FROM Inventory WHERE inventory_id IN (10, 11)');
    expect(unitRows.every((r) => r.availability === 'Available')).toBe(true); // Damaged -> Available too

    const [[penaltyCount]] = await pool.query('SELECT COUNT(*) AS n FROM Late_Penalties WHERE rental_id = ?', [
      checkout.rental_id,
    ]);
    expect(penaltyCount.n).toBe(0);

    const [depositRows] = await pool.query('SELECT amount FROM Deposits WHERE rental_id = ?', [checkout.rental_id]);
    expect(depositRows[0].amount).toBe(beforeDeposit[0].amount); // Deposits untouched (J-c)
  });

  it('late path, deterministic: backdated expected_return_date -> exactly one Pending penalty, days_overdue and penalty_amount match SQL truth', async () => {
    const checkout = await checkoutFresh([14], 3);

    // Checkout's date precheck forbids creating a late rental via the API
    // (consult finding #10) — backdate on the test pool instead. rental_date
    // must move back too, or `chk_rentals_expected` rejects the new
    // (now-past) expected_return_date.
    await pool.query(
      `UPDATE Rentals
          SET rental_date = DATE_SUB(NOW(), INTERVAL 6 DAY),
              expected_return_date = DATE_SUB(CURDATE(), INTERVAL 3 DAY)
        WHERE rental_id = ?`,
      [checkout.rental_id]
    );

    const [lineRows] = await pool.query('SELECT rental_item_id FROM Rental_Items WHERE rental_id = ?', [
      checkout.rental_id,
    ]);

    const res = await agent.post(`/api/rentals/${checkout.rental_id}/return`).send({
      items: [{ rental_item_id: lineRows[0].rental_item_id, return_condition: 'Good' }],
    });

    expect(res.status).toBe(200);
    expect(res.body.penalty).toBeTruthy();
    expect(res.body.penalty.days_overdue).toBe(3);

    const [[settingsRow]] = await pool.query('SELECT daily_penalty_rate FROM Settings ORDER BY setting_id LIMIT 1');
    expect(res.body.penalty.daily_penalty_rate).toBe(settingsRow.daily_penalty_rate);
    expect(Number(res.body.penalty.penalty_amount)).toBeCloseTo(3 * Number(settingsRow.daily_penalty_rate), 2);

    const [penaltyRows] = await pool.query('SELECT * FROM Late_Penalties WHERE rental_id = ?', [checkout.rental_id]);
    expect(penaltyRows).toHaveLength(1);
    expect(penaltyRows[0].status).toBe('Pending');
  });

  it('seed rental 2 (Overdue, units 2+5): return both Good -> Returned (never left Overdue, D5); days_overdue matches SQL DATEDIFF; both units Available', async () => {
    const [[expected]] = await pool.query(`SELECT DATEDIFF(CURDATE(), '2026-06-27') AS days`);

    const res = await agent.post('/api/rentals/2/return').send({
      items: [
        { rental_item_id: 2, return_condition: 'Good' },
        { rental_item_id: 3, return_condition: 'Good' },
      ],
    });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('Returned');
    expect(res.body.penalty).toBeTruthy();
    expect(res.body.penalty.days_overdue).toBe(expected.days);

    const [rentalRows] = await pool.query('SELECT status FROM Rentals WHERE rental_id = 2');
    expect(rentalRows[0].status).toBe('Returned');

    const [unitRows] = await pool.query('SELECT inventory_id, availability FROM Inventory WHERE inventory_id IN (2, 5)');
    expect(unitRows.every((r) => r.availability === 'Available')).toBe(true);
  });

  it('Lost path: one Lost + one Good -> Lost unit Retired, other Available', async () => {
    const checkout = await checkoutFresh([10, 11], 2);
    const [lineRows] = await pool.query(
      'SELECT rental_item_id, inventory_id FROM Rental_Items WHERE rental_id = ? ORDER BY inventory_id',
      [checkout.rental_id]
    );
    const lostLine = lineRows.find((l) => l.inventory_id === 10);
    const goodLine = lineRows.find((l) => l.inventory_id === 11);

    const res = await agent.post(`/api/rentals/${checkout.rental_id}/return`).send({
      items: [
        { rental_item_id: lostLine.rental_item_id, return_condition: 'Lost' },
        { rental_item_id: goodLine.rental_item_id, return_condition: 'Good' },
      ],
    });

    expect(res.status).toBe(200);

    const [unitRows] = await pool.query('SELECT inventory_id, availability FROM Inventory WHERE inventory_id IN (10, 11)');
    const byId = Object.fromEntries(unitRows.map((r) => [r.inventory_id, r.availability]));
    expect(byId[10]).toBe('Retired');
    expect(byId[11]).toBe('Available');
  });

  it('already returned (seed rental 3) -> 409, nothing written; concurrent double-submit -> exactly one 200 and one 409', async () => {
    const already = await agent.post('/api/rentals/3/return').send({
      items: [{ rental_item_id: 4, return_condition: 'Good' }],
    });
    expect(already.status).toBe(409);

    const checkout = await checkoutFresh([14], 3);
    const [lineRows] = await pool.query('SELECT rental_item_id FROM Rental_Items WHERE rental_id = ?', [
      checkout.rental_id,
    ]);
    const payload = { items: [{ rental_item_id: lineRows[0].rental_item_id, return_condition: 'Good' }] };

    const [resA, resB] = await Promise.all([
      agent.post(`/api/rentals/${checkout.rental_id}/return`).send(payload),
      agent.post(`/api/rentals/${checkout.rental_id}/return`).send(payload),
    ]);

    const statuses = [resA.status, resB.status].sort();
    expect(statuses).toEqual([200, 409]);

    const [returnedLines] = await pool.query('SELECT DISTINCT returned_at FROM Rental_Items WHERE rental_id = ?', [
      checkout.rental_id,
    ]);
    expect(returnedLines).toHaveLength(1); // exactly one set of line timestamps

    const [[penaltyCount]] = await pool.query('SELECT COUNT(*) AS n FROM Late_Penalties WHERE rental_id = ?', [
      checkout.rental_id,
    ]);
    expect(penaltyCount.n).toBeLessThanOrEqual(1);
  });

  // The old "not out (Cancelled rental) -> 409" case died with ADR-0023:
  // no status in the trimmed enum can represent a never-checked-out rental,
  // so the gate's not-out branch is unreachable through data. The
  // already-returned -> 409 case above still exercises the same guard.

  describe('validation -> 400 (and 404 for unknown rental id)', () => {
    it('empty items array -> 400', async () => {
      const res = await agent.post('/api/rentals/1/return').send({ items: [] });
      expect(res.status).toBe(400);
    });

    it('duplicate rental_item_ids -> 400', async () => {
      const res = await agent.post('/api/rentals/1/return').send({
        items: [
          { rental_item_id: 1, return_condition: 'Good' },
          { rental_item_id: 1, return_condition: 'Good' },
        ],
      });
      expect(res.status).toBe(400);
    });

    it('invalid return_condition -> 400', async () => {
      const res = await agent.post('/api/rentals/1/return').send({
        items: [{ rental_item_id: 1, return_condition: 'Stolen' }],
      });
      expect(res.status).toBe(400);
    });

    it('unknown rental_item_id (and coverage mismatch) -> 400', async () => {
      const res = await agent.post('/api/rentals/1/return').send({
        items: [{ rental_item_id: 999999, return_condition: 'Good' }],
      });
      expect(res.status).toBe(400);
    });

    it('missing a line (coverage, D6 no partial returns) -> 400, nothing written', async () => {
      const checkout = await checkoutFresh([11, 14], 3);
      const [lineRows] = await pool.query(
        'SELECT rental_item_id, inventory_id FROM Rental_Items WHERE rental_id = ? ORDER BY inventory_id',
        [checkout.rental_id]
      );

      const res = await agent.post(`/api/rentals/${checkout.rental_id}/return`).send({
        items: [{ rental_item_id: lineRows[0].rental_item_id, return_condition: 'Good' }],
      });
      expect(res.status).toBe(400);

      const [rentalRows] = await pool.query('SELECT status, actual_return_date FROM Rentals WHERE rental_id = ?', [
        checkout.rental_id,
      ]);
      expect(rentalRows[0].status).toBe('Active');
      expect(rentalRows[0].actual_return_date).toBeNull();

      // Transaction atomicity: returnRental() throws on the coverage mismatch
      // before markReturned()/stampLineReturn() run, so neither line's
      // returned_at was stamped and neither unit's availability flipped —
      // checked by specific rental_item_id/inventory_id, not a global count.
      const [returnItemRows] = await pool.query(
        'SELECT returned_at FROM Rental_Items WHERE rental_item_id IN (?)',
        [lineRows.map((l) => l.rental_item_id)]
      );
      expect(returnItemRows.every((r) => r.returned_at === null)).toBe(true);

      const [unitRows] = await pool.query('SELECT availability FROM Inventory WHERE inventory_id IN (?)', [
        lineRows.map((l) => l.inventory_id),
      ]);
      expect(unitRows.every((r) => r.availability === 'Rented Out')).toBe(true);
    });

    it('unknown rental id -> 404', async () => {
      const res = await agent.post('/api/rentals/999999/return').send({
        items: [{ rental_item_id: 1, return_condition: 'Good' }],
      });
      expect(res.status).toBe(404);
    });
  });
});
