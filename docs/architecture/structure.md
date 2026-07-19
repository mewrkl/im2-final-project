# Architecture — Folder Structure, Layering, Request Lifecycle

**Audience:** anyone implementing a feature. Follow this document mechanically —
it exists so no implementer ever has to decide *where* code goes or invent an
endpoint. Every "why" is in `docs/adr/` (referenced inline as ADR-NNNN);
product behavior is in `docs/prd/project.md` (D#/A# tags).

Fixed stack (A1): Node.js + Express, `mysql2/promise` with parameterized `?`
queries only (no ORM), plain JavaScript ES modules, MySQL ≥ 8.0.16, React +
Vite + Tailwind client, `express-session` + `bcryptjs`. Dev: Vite proxies
`/api/*` to Express on port 3000 (same-origin — **no CORS middleware**,
ADR-0002). Prod: Express serves `client/dist`.

---

## 1. Server folder tree

Layer-first (matches the committed repo layout). Implementing module *X*
always means the same four basenames in four folders — `routes/X.js`,
`controllers/X.js`, `services/X.service.js`, `db/X.js` — even when the service
is a pass-through (ADR-0001).

```
server/
  package.json            # "type": "module"
                          # deps: express, mysql2, express-session,
                          #       express-mysql-session, bcryptjs, dotenv
                          # devDeps: vitest, supertest
  .env.example            # DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME,
                          # SESSION_SECRET, PORT, NODE_ENV  (copy to .env)
  src/
    server.js             # entry ONLY: load dotenv, ping pool (SELECT 1),
                          # app.listen(config.port); SIGINT/SIGTERM →
                          # pool.end() + session store close (clean exit)
    app.js                # builds and EXPORTS the express app, no listen()
                          # (supertest imports it). Mount order is load-bearing
                          # — see §4.
    config.js             # reads process.env once → frozen config object
                          # { isProd, port, db: {...}, session: {...} }
    db/
      pool.js             # mysql2/promise createPool:
                          #   dateStrings: true        (ADR-0006)
                          #   multipleStatements: false (ADR-0010)
      customers.js  categories.js  inventory.js
      rentals.js          # Rentals + Rental_Items SQL; exports markOverdue()
                          # and listDueToday() (the dashboard reuses both)
      deposits.js   damage.js  maintenance.js  maintenanceEvents.js
                          # maintenanceEvents.js: insert + read only for
                          # Maintenance_Events — append-only by construction,
                          # not by trigger (ADR-0025)
      penalties.js
      staffUsers.js       # shared by auth + staff services; getAuthById()
                          # is the password-change endpoint's own lookup
                          # (by id, not username)
      settings.js
      reports.js          # the 5 reports re-encoded with ? params (ADR-0010)
      dashboard.js        # operational counts + due-today/overdue reads
                          # (Staff-visible landing screen, not an admin report)
    services/
      auth.service.js       staff.service.js      customers.service.js
      categories.service.js inventory.service.js  rentals.service.js
      deposits.service.js   damage.service.js     maintenance.service.js
      penalties.service.js  settings.service.js   reports.service.js
      dashboard.service.js  # markOverdue(pool) first (ADR-0009), then reads
    controllers/
      (same basenames: auth.js, staff.js, customers.js, categories.js,
       inventory.js, rentals.js, deposits.js, damage.js, maintenance.js,
       penalties.js, settings.js, reports.js, dashboard.js)
    routes/
      index.js            # const api = Router(); api.use('/auth', authRoutes);
                          # ... one line per module; exported, mounted at /api
      auth.js  enums.js  staff.js  customers.js  categories.js  inventory.js
      rentals.js  deposits.js  damage.js  maintenance.js  penalties.js
      settings.js  reports.js  dashboard.js
    middleware/
      asyncHandler.js     # fn => (req,res,next) =>
                          #   Promise.resolve(fn(req,res,next)).catch(next)
      requireAuth.js      # 401 { error } if !req.session.user
      requireAdmin.js     # 403 { error } if role !== 'Administrator'
      notFound.js         # 404 { error: 'Not found' } for unmatched /api/*
      errorHandler.js     # 4-arg; AppError → err.status, else 500 generic.
                          # Logs method+path+status ONLY — never bodies,
                          # gov-ID values, or password hashes (ADR-0001)
    shared/
      enums.js            # SINGLE source of every DB ENUM value (ADR-0004)
      validate.js         # required/string/int/positiveInt/decimal/date/
                          # enumOf/boolean → throw AppError(400, msg)
      AppError.js         # class AppError extends Error { status, message }
      sessionStore.js     # express-mysql-session store,
                          # createDatabaseTable: false (ADR-0003); own
                          # callback-style connection options — NOT the
                          # promise pool
```

### Layer responsibilities (ADR-0001)

| Layer | Does | Never does |
|---|---|---|
| **routes/** | URL + HTTP method + guards (`requireAuth`, `requireAdmin`), wraps controller in `asyncHandler` | logic, SQL, validation |
| **controllers/** | parse `req` (params/query/body), validate via `shared/validate` + `shared/enums`, call one service, `res.status(...).json(...)` | SQL, transactions, business rules |
| **services/** | business rules, transactions, composing db calls | touching `req`/`res`, writing SQL text |
| **db/** | parameterized SQL functions; **executor (pool or conn) as first argument** | business decisions, HTTP anything |

**Executor-first rule (ADR-0005):** `listCustomers(pool, filter)`,
`insertRental(conn, data)`. Reads pass the pool (autocommit); anything inside
a transaction passes the dedicated connection. This makes the mysql2
"pool.query silently escapes the transaction" trap unreachable.

**Transaction template (ADR-0005)** — the only shape transactions take:

```js
const conn = await pool.getConnection();
try {
  await conn.beginTransaction();
  // ... every statement via db functions, passing `conn`
  await conn.commit();
  return result;
} catch (err) {
  await conn.rollback();
  throw err;
} finally {
  conn.release();
}
```

---

## 2. Request lifecycle (canonical walk-through: checkout)

`POST /api/rentals` — the most demanding request; everything else is a subset.

1. **express-session** loads `req.session` from the `sessions` table via the
   cookie (ADR-0003).
2. **routes/rentals.js** matches; `requireAuth` passes (any authenticated
   role — checkout is a Staff operation).
3. **asyncHandler** wraps the controller call.
4. **controllers/rentals.js → checkout:** validates body —
   `customer_id` positiveInt, `inventory_ids` non-empty int array,
   `expected_return_date` date, optional `deposit_override` decimal, optional
   per-line `checkout_condition` strings. Any failure throws `AppError(400)`.
5. **services/rentals.service.js → checkout** (one transaction, ADR-0005):
   1. `SELECT … FOR UPDATE` the inventory rows.
   2. Reject unless every unit is `'Available'` → `AppError(409)`; reject if
      the customer is missing or `is_active = 0` → `AppError(422)` (D10).
   3. `INSERT Rentals` (customer, staff from session, expected date).
   4. `INSERT Rental_Items` per unit — snapshot `daily_rate` and
      `checkout_condition` (D9); `line_subtotal =
      GREATEST(DATEDIFF(expected_return_date, DATE(rental_date)), 1) ×
      daily_rate` computed in SQL (D8, ADR-0006, ADR-0007).
   5. `UPDATE Rentals.total_amount` = sum of line subtotals.
   6. `INSERT Deposits` — amount = sum of units' `deposit_amount`s, or the
      staff override (D7); status `'Held'`.
   7. `UPDATE Inventory SET availability = 'Rented Out'`.
   8. `commit()`.
6. **Controller** sends `201 { rental_id, total_amount, deposit_id, ... }`.

**Error path:** anything thrown → `asyncHandler` → `next(err)` →
`errorHandler`: `res.status(err.status || 500).json({ error: message })`
(generic message when 500). No stack traces or SQL in responses; no request
bodies, gov-IDs, or hashes in logs. Unmatched `/api/*` → `notFound` → 404.

---

## 3. API surface

Roles: **S** = any authenticated user, **A** = Administrator only, **P** =
public. Builders implement exactly these routes — nothing extra, nothing
renamed. ★ = runs `markOverdue(pool)` first (ADR-0009).

| Module | Routes |
|---|---|
| **auth** | `POST /api/auth/login` P · `POST /api/auth/logout` S · `GET /api/auth/me` S · `POST /api/auth/password` S (self-service change; 400 on wrong current password — never 401) |
| **enums** | `GET /api/enums` S — all enum arrays for UI dropdowns (ADR-0004) |
| **dashboard** | S: `GET /api/dashboard` ★ — Staff-visible operational snapshot (stats + due-today + overdue) |
| **staff** | A: `GET /api/staff` · `POST /api/staff` · `GET /api/staff/:id` · `PUT /api/staff/:id` · `PATCH /api/staff/:id/active` |
| **customers** | S: `GET /api/customers?search=` · `POST /api/customers` · `GET /api/customers/:id` · `PUT /api/customers/:id` · `PATCH /api/customers/:id/active` (D10) · `GET /api/customers/:id/rentals` |
| **categories** | S: `GET /api/categories` · `POST /api/categories` · `PUT /api/categories/:id` — A: `DELETE /api/categories/:id` (FK RESTRICT blocks if referenced) |
| **inventory** | S: `GET /api/inventory?availability=&category=&search=` · `POST /api/inventory` · `GET /api/inventory/:id` · `PUT /api/inventory/:id` · `PATCH /api/inventory/:id/availability` (manual **Retired only** — a unit enters Under Maintenance solely by having a maintenance log booked against it, never by this route) · `GET /api/inventory/:id/history` |
| **rentals** | S: `GET /api/rentals?status=&customer=` ★ · `GET /api/rentals/overdue` ★ · `GET /api/rentals/:id` ★ · `POST /api/rentals` (checkout, txn) · `POST /api/rentals/:id/return` (txn, §3.1) |
| **deposits** | S: `GET /api/deposits?status=&uncovered=` (default Held view; `uncovered` filters `uncovered_status` and **suppresses** the Held default — a Held deposit's balance is always NULL, so inheriting it would make the page structurally empty) · `GET /api/deposits/:id` · `GET /api/deposits/:id/suggestion` (A7: `amount − penalty − damage charges`, + `unassessed_lines`) · `POST /api/deposits/:id/resolve` (rental must be closed out — Returned/Cancelled, D13; Full Refund refused while charges stand; blocked while a `Damaged` **or** `Lost` line has no assessment — ADR-0016; blocked while the rental's penalty is still `Pending` — resolve or waive it first, ADR-0018) · `POST /api/deposits/:id/settle-balance` (`{uncovered_status:'Paid'` or `'Written Off'}` — D12, ADR-0012). *Deposits are created inside the checkout txn — no standalone POST.* |
| **damage** | S: `POST /api/damage` (body may set `spawnMaintenance: true`) · `GET /api/damage/:id` · `GET /api/damage?rental_item=` |
| **maintenance** | S: `GET /api/maintenance?status=&inventory=` · `GET /api/maintenance/summary` · `POST /api/maintenance` (session user required for audit attribution; gated — 409 against a Rented Out or Retired unit; flips an eligible unit → Under Maintenance; writes a creation event) · `GET /api/maintenance/:id` (returns the log **plus an `events` array**, its full stage history) · `PATCH /api/maintenance/:id/status` (session user required; body `{status, actual_cost?, note?}` — `actual_cost` required when `status: 'Completed'`, `note` required when `status: 'Cancelled'`; either terminal stage **refcounts** the revert → Available against any other open log) |
| **penalties** | S: `GET /api/penalties?status=` · `GET /api/penalties/:id` · `POST /api/penalties/:id/resolve` (`{status:'Resolved', resolution_method}` or `{status:'Waived'}`). *Created Pending inside the late-return txn — no standalone POST.* |
| **settings** | S: `GET /api/settings` — A: `PUT /api/settings` |
| **reports** | A: `GET /api/reports/rental-history?start=&end=&category=&customer=&unit=` ★ · `/equipment-utilization?start=&end=` → `{perUnit, perCategory}` · `/deposit-summary?start=&end=` · `/maintenance-cost?start=&end=` → `{perUnit, perCategory}` · `/penalty-collection?start=&end=` → `{detail, rollup}` (ADR-0010) |

### 3.1 The two write-flows builders must NOT invent

**Return** (`POST /api/rentals/:id/return`, one transaction, D5/D6):
1. Load the rental `FOR UPDATE`; reject if already `Returned`/not out.
2. Set `actual_return_date = NOW()`, `status = 'Returned'` — **always
   Returned, never left Overdue** (D5).
3. Stamp every line's `returned_at` with the same timestamp (D6 — no partial
   returns) and record each line's `return_condition` from the request body.
4. Availability per line: `Good`/`Damaged` → `'Available'`; `Lost` →
   `'Retired'`. (A Damaged unit goes back to Available until staff create a
   maintenance log, which flips it — matching seed data semantics. A later
   `Total Loss` assessment retires it instead.)
   **This is also the loss-declaration path** (ADR-0012): a customer who never
   comes back is closed out here, with the missing units marked `Lost`. There
   is no separate declare-loss endpoint and no `Lost` rental status — the
   rental still ends `Returned` per D5, and its deposit only becomes
   resolvable once it does (D13).
5. If `DATE(actual_return_date) > expected_return_date`: insert one
   `Late_Penalties` row — `status 'Pending'`,
   `days_overdue = DATEDIFF(DATE(actual_return_date), expected_return_date)`,
   `daily_penalty_rate` copied from Settings (ADR-0007). Never write
   `penalty_amount` (STORED generated — MySQL error 3105). On-time or same-day
   returns create **no** penalty row at all — a 0-day insert violates
   `chk_penalty_days (>= 1)` and would roll back the return.
6. Commit. Deposit resolution is a **separate follow-up call**
   (`POST /api/deposits/:id/resolve`), not part of the return txn.

**Damage → maintenance** (`POST /api/damage` with `spawnMaintenance: true`,
one transaction): insert the assessment; insert a `Maintenance_Logs` row
(`maintenance_type` is the caller's choice, **defaulting to `'Corrective'`**
when omitted — not hardcoded; `assessment_id` linked; `estimated_cost` set
from the assessment's `repair_cost`); flip the unit to `'Under Maintenance'`;
write the log's creation event to `Maintenance_Events` (`from_stage` NULL,
`recorded_by` the session user) in the same transaction. Refused (409) when
`severity = 'Total Loss'` — a written-off unit is not repaired.

**Deposit resolution** (`POST /api/deposits/:id/resolve`, one transaction,
ADR-0012) is the one resolve-style endpoint that is **not** a lone guarded
UPDATE: it X-locks the `Deposits` row (`FOR UPDATE`), then reads the rental's
charges and writes the shortfall snapshot from them in the same transaction.
`POST /api/damage` locks that same row, so a charge can never land between the
two. Lock order: damage takes `Rental_Items → Deposits`; resolution takes
`Deposits` only and reads everything else non-locking — locking `Rentals` here
would close a deadlock cycle with the return flow.

**Total Loss / Lost** (ADR-0012): a `Lost` line's assessment must be
`severity 'Total Loss'` (422 otherwise); the converse is open — an item can come
back `Damaged` and still be beyond repair. `Total Loss` retires the unit inside
the same transaction and cannot spawn maintenance (409): a written-off unit is
not repaired. An assessment is refused once the rental's deposit is resolved
(409) — the shortfall is snapshotted there, so a later charge could never reach
it.

### Lazy overdue flip (ADR-0009, ADR-0015)

`db/rentals.js` exports `markOverdue(executor)` — **two statements, and the
order matters** (ADR-0015). Select the candidates, then update them **by
primary key**:

```sql
SELECT rental_id FROM Rentals
WHERE status = 'Active' AND actual_return_date IS NULL
  AND expected_return_date < CURDATE();

UPDATE Rentals SET status = 'Overdue'
WHERE rental_id IN (...)          -- drives the PRIMARY key first
  AND status = 'Active' AND actual_return_date IS NULL
  AND expected_return_date < CURDATE();
```

Do **not** collapse this back into one `UPDATE ... WHERE status = 'Active'`.
That form is driven by `idx_rentals_status`, so it holds index locks and then
waits for the PRIMARY rows it updates — the opposite order from a return, which
holds its PRIMARY row (`SELECT ... FOR UPDATE`) and then waits to maintain that
same index. The two deadlocked (errno 1213) and InnoDB rolled a victim back into
a bare HTTP 500. `EXPLAIN` is the check: the UPDATE must report `key: PRIMARY`.
Skip the UPDATE entirely when the SELECT returns nothing — `IN ()` is a syntax
error. The gap between the two is benign: the UPDATE re-checks the same
predicate, so a row that stopped being Active is simply not flipped. The SELECT
must stay non-locking — `FOR UPDATE` there reintroduces the very order this
removes.

Called on the **pool** (autocommit, never inside another transaction) by the ★
endpoints above, before their SELECT. It is a named, greppable service-layer
call — deliberately not middleware.

---

## 4. app.js mount order (load-bearing)

```
session middleware → express.json() → /api router (routes/index.js)
  → [prod only] express.static(client/dist) → SPA fallback (non-/api GET → index.html)
  → notFound (unmatched /api/*) → errorHandler (last)
```

Wrong order shadows API 404s with index.html. `app.js` never calls
`listen()` — that is `server.js`'s job (supertest imports the app directly).

---

## 5. Cross-cutting rules

- **Enums:** `shared/enums.js` is the single source; values byte-match the DB
  (`'Rented Out'`, `'Full Refund'`, `'Deposit Deduction'`, `'In Progress'`,
  `'Total Loss'`). Server validation and UI dropdowns (via `GET /api/enums`)
  both derive from it (ADR-0004).
- **Dates:** strings end-to-end (`dateStrings: true`); ALL day math in SQL
  (`DATEDIFF`, `CURDATE`, `GREATEST(…, 1)`); no JS `Date` arithmetic
  (ADR-0006).
- **Session cookie:** `httpOnly: true`, `sameSite: 'lax'`,
  `secure: 'auto'` — Secure only over actual TLS; production here is
  plain-HTTP localhost, where a hard `secure: true` cookie is silently
  dropped and login breaks (ADR-0002 as amended 2026-07-08). Session store
  gets its own callback-style options object, never the promise pool
  (ADR-0003).
- **Passwords:** `bcryptjs`, cost 10 — matches the seeded `$2b$10$` hashes; do
  not change cost without re-seeding (ADR-0002).
- **Generated column:** never name `Late_Penalties.penalty_amount` in
  INSERT/UPDATE (ADR-0007).
- **Lock order — PRIMARY before any secondary index.** An `UPDATE` whose
  `WHERE` is driven by a secondary index holds index locks and then waits for
  the PRIMARY rows it updates; anything holding a PRIMARY row (`SELECT … FOR
  UPDATE`) and then maintaining that same index waits the other way, and the
  two deadlock (errno 1213 → a bare 500). Select the ids first, update by
  primary key, and check with `EXPLAIN` that the UPDATE reports `key:
  PRIMARY` — this is why `markOverdue` is two statements (ADR-0015). The
  table-level order is checkout/return `Rentals → Rental_Items → Inventory`
  (ascending id), damage `Rental_Items → Deposits → Inventory`, deposit
  resolution `Deposits` only (ADR-0005, ADR-0012).
- **Reports:** two-SELECT reports = two awaited `?` queries; date `?`s inside
  the LEFT JOIN subqueries bind in statement order; `multipleStatements`
  stays `false` (ADR-0010).
- **Privacy:** gov-ID is only ever `gov_id_type` + `gov_id_last4` (D1); never
  log request bodies, gov-ID values, or password hashes.
- **HTTP status conventions:** 400 validation, 401 unauthenticated,
  403 forbidden (role), 404 missing resource, 409 state conflict (unit not
  Available, already returned), 422 business-rule rejection (inactive
  customer), 500 unexpected (generic message).

---

## 6. Client structure (summary)

```
client/
  src/
    api/          # one fetch wrapper per module; credentials: 'include';
                  # 401 responses force a logout (opted out of only for
                  # login/me; the password-change endpoint returns 400 on a
                  # wrong current password precisely so this never fires)
    pages/        # one page component per module (10 modules), plus
                  # CustomerDetail.jsx (consumes the pre-existing
                  # GET /api/customers/:id + /:id/rentals, routed at
                  # customers/:id) and RentalSettle.jsx (the guided
                  # settlement walkthrough — steps built from live rental
                  # state, routed at rentals/:id/settle; ADR-0017)
    components/   # shared table / form / modal / status-badge set —
                  # build FIRST, reuse everywhere; plus StatTile.jsx
                  # (extracted from Reports.jsx), ErrorBoundary.jsx,
                  # ChangePasswordModal.jsx, and DamageBody.jsx /
                  # PenaltyResolveBody.jsx / DepositResolveBody.jsx
                  # (extracted from their *Modal.jsx so one form renders
                  # both in a modal and inline on RentalSettle)
    context/      # AuthContext, EnumsContext, and ToastContext
                  # (ToastProvider + useToast(), success/error variants)
    lib/          # format.js, plus csv.js (toCsv/downloadCsv, RFC 4180)
    App.jsx       # routes + auth gate (fetches /api/auth/me on load);
                  # provider nesting is AuthProvider > EnumsProvider >
                  # ToastProvider > ErrorBoundary > AppRoutes (a render
                  # error below ErrorBoundary can't take the toast stack
                  # down with it)
```

Vite dev proxy: `/api` → `http://localhost:3000`. UI dropdowns populate from
`GET /api/enums` — never hard-code enum values in the client (ADR-0004).
Reports render with Recharts following the dataviz skill guidance, and
export their on-screen columns to CSV client-side (no server change).

---

## 7. Module → table map

| Module | Tables written | Spec |
|---|---|---|
| auth | sessions (via store) | PRD §5.10, ADR-0002/0003 |
| staff | Staff_Users | PRD §5.10 |
| customers | Customers | PRD §5.1 |
| categories | Equipment_Categories | PRD §5.2 |
| inventory | Inventory | PRD §5.3 |
| rentals | Rentals, Rental_Items, Deposits, Inventory.availability, Late_Penalties (on late return) | PRD §5.4–5.6, §5.9 |
| deposits | Deposits (resolution + shortfall settlement only) | PRD §5.6 |
| damage | Damage_Assessments, Maintenance_Logs (spawn), Maintenance_Events (spawn's creation event), Inventory.availability | PRD §5.7 |
| maintenance | Maintenance_Logs, Maintenance_Events, Inventory.availability | PRD §5.8 |
| penalties | Late_Penalties (resolution only) | PRD §5.9 |
| settings | Settings | PRD §5.11 |
| reports | — (read-only) | PRD §5.12, ADR-0010 |
| dashboard | — (read-only) | ADR-0009 |
```
