# Architecture Overview

A plain-language walkthrough of how this app works end-to-end, for reference when
explaining or reasoning about the codebase. Written at the "I know the stack exists
but want the mental model" level — not exhaustive API docs.

## The three pieces

- **Client** (`client/`) — React + Vite + Tailwind. What you see in the browser.
- **Server** (`server/`) — Node.js + Express. The API that the browser talks to.
- **Database** — MySQL. Where the data actually lives.

They're three separate processes even in development; in production, the server
also serves the client's built files, so it collapses to one process.

## How a request flows, step by step

**1. Browser (React)**

The app is a single-page app (SPA): one HTML page is loaded once, and React swaps
content in and out as you navigate — no full page reloads. Pages live in
`client/src/pages/` (one per module: Dashboard, Inventory, Rentals, etc.), and
shared UI (tables, modals, buttons, form fields) lives in `client/src/components/`.

When you click something like "Save Rental," a page component calls a function in
`client/src/api/` — a thin wrapper around the browser's `fetch()` — which sends an
HTTP request to `/api/...`.

**2. Getting to the server**

- **In development**, two servers run side by side: Vite on port 5173 (serving the
  React app) and Express on port 3000 (the API). Vite is configured to proxy any
  request starting with `/api/` straight through to Express. From the browser's
  point of view it looks like one origin, which is why there's no CORS setup needed.
- **In production**, there's only one server: Express serves the built React files
  (`client/dist`) directly, and also answers `/api/*`. One process, one port.

**3. Express routing (`server/src/routes/`)**

Each route file maps a URL to a handler and applies middleware — most importantly
`requireAuth` (must be logged in) and `requireAdmin` (must be an Administrator, for
routes like Reports and Settings). Route files are intentionally thin: they don't
contain business logic, just wiring.

**4. Controllers → Services → DB (the 4-layer pattern)**

Every module follows the same four layers:

- **`controllers/`** — reads the incoming request (URL params, query string, body),
  calls the right service function, and shapes the HTTP response (status code + JSON).
- **`services/`** — the actual business rules live here. Example: "reject checkout
  if the unit isn't Available," "a late penalty is days-overdue × the configured
  daily rate," "flip a rental to Overdue the moment it's read past its expected
  return date." This is where the product decisions from the PRD actually become code.
- **`db/`** — thin functions that run parameterized SQL (`?` placeholders — never
  string-concatenated SQL, which is what prevents SQL injection). These functions
  take a database connection as their first argument, which is what lets a service
  run several of them inside one transaction.

The reason for splitting it this way: a bug in "how is a penalty calculated" is
isolated to one service file, not scattered across route handlers and raw SQL
scattered through the codebase.

**5. MySQL**

Ten domain tables (Inventory, Customers, Rentals, Rental_Items, Deposits, etc.)
enforce the same rules the JS code enforces, as a second line of defense:

- Foreign keys stop you from referencing a customer or unit that doesn't exist.
- `CHECK` constraints stop invalid data (e.g. an expected return date before the
  rental date).
- `UNIQUE` on `serial_number` stops two units from sharing a serial.
- `ENUM` columns constrain status fields (e.g. a unit's availability can only be
  `Available`, `Rented Out`, `Under Maintenance`, or `Retired`).

Even if a bug slipped past the service-layer checks, the database itself would
reject the bad write.

## Logging in and staying logged in (sessions)

There's no login token stored in the browser's JavaScript. Instead:

1. You submit credentials to `POST /api/auth/login`.
2. Express checks the password (hashed with bcrypt, never stored in plain text)
   against `Staff_Users`.
3. On success, Express creates a **session** — a record of who you are — and stores
   it server-side (in MySQL, in a `sessions` table), not in the browser.
4. The browser gets a cookie (`httpOnly`, so JavaScript can't read it) that's just
   a session ID pointing at that server-side record.
5. Every later request automatically includes that cookie, so `requireAuth` can
   look up who's making the request without you re-entering a password.

This is why there's no "customer login" today — only `Staff_Users` has any
credential at all. `Customers` are records staff manage, not accounts that log in.

## How the database works

**The shape**: MySQL 8, InnoDB, `utf8mb4`. **Ten domain tables**, plus two
supplemental ones (`Settings`, `sessions`) that are deliberately *not* counted
among the ten. Everything lives in `db/schema.sql`.

The ten: `Equipment_Categories`, `Inventory`, `Customers`, `Staff_Users`,
`Rentals`, `Rental_Items`, `Deposits`, `Damage_Assessments`,
`Maintenance_Logs`, `Late_Penalties`.

**How they relate**, in one pass: a category has many `Inventory` units, and a
unit is one *physical, serialized* item — one row per real camera, not a
quantity count. A `Rental` is a header (one customer, one staff member) with
`Rental_Items` as its lines, one unit per line. `Deposits` and `Late_Penalties`
are 1:1 with a rental, enforced by a `UNIQUE (rental_id)`. A
`Damage_Assessment` attaches to a returned line; a `Maintenance_Log` attaches to
a unit and *may* have been spawned by an assessment (hence nullable).

House conventions: surrogate primary keys named `<entity>_id`, money is always
`DECIMAL(10,2)` (never a float — money and binary floating point don't mix), and
every state field is an `ENUM` rather than a loose string.

**Constraints are tiered on purpose** (ADR-0008). `ON DELETE` is not one
blanket choice:

- **RESTRICT** is the default, and it guards financial records — you cannot
  delete a customer, unit, or rental that a deposit, penalty, or damage charge
  depends on.
- **CASCADE** only where a real composition exists: deleting a rental header
  takes its `Rental_Items` lines with it, because a line has no meaning alone.
- **SET NULL** for genuinely optional links — deleting an assessment leaves its
  maintenance log standing, just no longer damage-linked.

`CHECK` constraints encode the rules that are always true: `chk_rentals_expected`
(a return date can't precede the rental date), `chk_deposit_refund` (a refund is
between zero and the deposit — a shortfall is a separate fact, never a negative
refund), and `chk_deposit_uncovered_pair`, which enforces that the outstanding
amount and its status are both set or both null, so there's never a balance
nobody is tracking.

**Worth knowing if asked**: MySQL 8 rejects non-deterministic functions like
`CURDATE()` inside a `CHECK` (errno 3814). So "an acquired date can't be in the
future" *cannot* live in the schema — it's enforced in the service layer, where
"today" can be read at write time. The schema comment says so explicitly. Rules
that are time-relative go in code; rules that are timeless go in the database.

**3NF, and the one deliberate exception** (ADR-0007). The design is in third
normal form, with financial snapshots stored rather than derived —
`line_subtotal`, `total_amount`, `daily_rate` on the line, `days_overdue`. Strict
3NF purism says don't store what you can derive. The answer is that **a bill is a
contract**: if an admin edits a unit's daily rate next month, a live-derived bill
would silently rewrite history — which is the exact deposit-dispute failure this
system exists to prevent. The frozen value is what was agreed, not a cached copy
of something still changing.

The contrast is the sharpest part of the design: `Late_Penalties.penalty_amount`
is a **`STORED` generated column** (`days_overdue * daily_penalty_rate`),
declared in the schema and never written by application code. Its inputs are
already frozen on the row, so the dependency is declared and 3NF stays intact.
Snapshot where the source can drift; generate where it can't.

**Privacy**: a customer's government ID number is never stored. The schema keeps
the ID *type*, the *last four digits*, and an HMAC-SHA256 hash of the full
number — enough to detect duplicates and to search, without holding the number
itself (RA 10173).

### How the database is wired into the backend

**One connection pool** (`server/src/db/pool.js`) using `mysql2/promise`, with
`connectionLimit: 10`. Three of its settings are decisions, not defaults:

```js
dateStrings: true,        // dates stay strings; day math happens in SQL (ADR-0006)
multipleStatements: false // batched SQL is never sent as one string
```

`dateStrings` keeps JS `Date` out of the picture entirely — `DATEDIFF`/`CURDATE`
do the day counting in SQL, so there's no timezone drift around midnight.
`multipleStatements: false` means even a successful injection couldn't chain a
second statement. And placeholders are always positional `?` — the driver sends
values separately from SQL, which is what actually prevents injection.

**The `db/` layer is one module per table** (`inventory.js`, `rentals.js`,
`deposits.js`…), and every function takes its **executor as the first argument**:

```js
export async function lockByIds(executor, ids) {
  const [rows] = await executor.query(
    `SELECT … FROM Inventory WHERE inventory_id IN (…) FOR UPDATE`, ids);
```

That one convention is what makes transactions possible. The same function works
whether you hand it the pool (a plain read) or a dedicated connection (inside a
transaction), so a service can run several db functions as one atomic unit.

**Transactions** (ADR-0005). A service takes a connection out of the pool, begins,
and passes *that connection* to every db call before committing. This avoids a
real `mysql2` trap: calling `pool.query()` between `beginTransaction` and
`commit` silently runs on a **different** connection — outside the transaction
you think you're in. The rule the code follows is that the pool never appears
between begin and commit.

**Locking is how double-booking is prevented** — the system's whole reason to
exist. Checkout doesn't read availability and then write it; it takes
`SELECT … FOR UPDATE` row locks on the units first, so two staff can't both see
the same camera as Available. Two details worth being able to say out loud:

- Unit IDs are **sorted ascending before locking**, so every concurrent checkout
  acquires locks in the same global order. Consistent ordering turns what would
  be deadlocks into ordinary lock waits.
- That principle was learned the hard way. ADR-0014 recorded a measured deadlock
  between the overdue flip and a concurrent return; ADR-0015 fixed it by making
  `markOverdue` take its locks primary-key first. The fix was a lock *order*
  change — retrying had already been tried and doesn't fix an inversion.

**No migration tool.** `db/schema.sql` is the single source of truth: idempotent
and re-runnable, dropping objects in FK-safe order before recreating them. Reset
is just re-running schema then seed. This is also why the `sessions` table is
declared in `schema.sql` rather than letting `express-mysql-session` auto-create
it (ADR-0003) — all DDL comes from committed `.sql` files, with nothing appearing
in the database that isn't in the repo.

The five report queries live as named `.sql` files in `db/queries/`, and
`db/data-dictionary.md` documents every column.

## How the frontend is designed

**The stack, and what's deliberately absent**

React 19, Vite 6, Tailwind CSS 4, React Router 7, and Recharts for the two report
charts. What's *not* there is the point: no component library (no MUI, no shadcn),
no state library (no Redux), no data-fetching library (no React Query). Every
table, modal, and form field in the app is built from primitives in
`client/src/components/`. The tradeoff is more code written once, in exchange for
no dependency dictating how the UI looks or behaves.

**A deliberately small set of design tokens**

Tailwind 4 has no `tailwind.config.js` — the theme is a `@theme` block at the top
of `client/src/index.css`. The palette is intentionally narrow:

- **One accent colour** (a cobalt blue, `--color-accent-600` for fills), used only
  for primary actions, the active nav item, and focus rings.
- **Cool gray** for everything structural — page background, cards, borders, text.
- **Three status tones only** — green, amber, red — and each has just three stops
  rather than a full ramp, because status is the only thing they're allowed to mean.
- **One font family, three radius values, two shadows.**

The constraint is the design system. When there's only one accent, anything blue
on screen is unambiguously "the action here," and nothing has to be negotiated
per-page. `index.css` also defines a global `:focus-visible` ring, so every
control in the app is keyboard-accessible without any component asking for it.

**The shell** (`components/Layout.jsx`)

A persistent left sidebar plus a scrolling content area — no top bar on desktop.
The nav is generated from two arrays, `OPERATIONS_LINKS` and `ADMIN_LINKS`,
rendered as labelled groups. Below the `lg` breakpoint the sidebar becomes an
off-canvas drawer behind a hamburger. The Administration group only renders for
Administrators — but that is *cosmetic gating only*; the real enforcement is the
server's `requireAdmin` middleware. Hiding a link is a courtesy, not security.

**Components are configured, not copy-pasted**

The clearest example is `Table.jsx`, which takes columns as configuration rather
than markup:

```js
columns: [{ key, header, render?, align?, nowrap?, width?, truncate? }]
```

Every list screen — Inventory, Rentals, Deposits, Penalties — describes its
columns as data and gets identical spacing, empty states, keyboard-accessible
rows, and truncation behaviour for free. Column widths come from a shared scale in
`lib/tableWidths.js`, so a date column is the same width on every page in the app
instead of being re-guessed per screen. `Modal.jsx` is similar: one dependency-free
modal that owns its focus trap, Escape handling, and focus restoration, so no
feature has to re-solve accessibility. `StatusBadge.jsx` is the single place enum
strings map to colours.

**How pages get their data**

`api/client.js` is one small `fetch` wrapper that every API module goes through.
It sends the session cookie, parses JSON, and throws a typed `ApiError` carrying
the HTTP status. Above it sit three contexts — `AuthContext` (who's logged in),
`EnumsContext` (dropdown options fetched from the DB, never hardcoded), and
`ToastContext` (success/error messages) — and two hooks, `usePaginatedList` and
`useSectionList`, which standardise loading, error, and empty states so no page
invents its own. Because a 401 anywhere clears the auth state, an expired session
returns you to the login screen without a reload or a redirect loop.

**Routing and the auth guard** (`App.jsx`)

The guard is structural rather than per-route: if there's no user, *every* path
renders `Login` — there is no `/login` route to protect or forget. After signing
in, the URL you originally attempted is restored. Admin routes are wrapped in
`RequireAdmin`, which renders a Forbidden page instead of redirecting, so the
denial is visible rather than silently confusing. An `ErrorBoundary` wraps the
route tree, so a crash in one page shows a recovery screen instead of a white page.

## Why this shape

- **Layering** (routes → controllers → services → db) keeps each concern in one
  place, so changes are localized instead of rippling through the whole request path.
- **A small token set and configured components** mean consistency is structural,
  not a matter of discipline — pages can't drift apart, because they aren't the
  ones making styling decisions.
- **Client-side role gating is cosmetic on purpose.** The sidebar hides what you
  can't use; the server is what actually refuses. Two mechanisms, one source of truth.
- **The database enforces what is timeless; the services enforce what is
  time-relative.** That line is why some rules are CHECK constraints and others
  live in JavaScript — it's a division of labour, not an inconsistency.
- **Server-side sessions** mean logging someone out (or expiring a session) is a
  single server-side action — there's no token floating around the client that has
  to independently expire.
- **The database enforcing its own rules** means the data stays correct even if
  application code has a bug — integrity doesn't depend on every code path
  remembering to check.
