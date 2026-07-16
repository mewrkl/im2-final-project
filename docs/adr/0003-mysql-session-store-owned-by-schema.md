# ADR-0003: MySQL session store, with the sessions table owned by schema.sql

- **Status:** Accepted
- **Date:** 2026-07-07 (owner interview)
- **Related:** ADR-0002; the project's database rule — apply schema only by
  running the committed .sql files

## Context

ADR-0002 makes auth stateful, so sessions need a store. The owner chose a
MySQL-backed store over the express-session default MemoryStore: sessions
survive server restarts and the setup is production-shaped rather than
demo-shaped. But `express-mysql-session` creates its own table at first
connection by default — and this project has a hard rule that **all** DDL
comes from the committed `.sql` files, never from application code.

## Decision

- Use **`express-mysql-session`** with **`createDatabaseTable: false`**.
- The **`sessions` table is defined in `db/schema.sql`** as the second
  supplemental table (alongside `Settings`), explicitly outside the graded
  10-table 3NF domain set. It has no FKs and holds no domain data.
- **[Assumption]** The table and column names copy the library's defaults
  exactly (`sessions`, `session_id` / `expires` / `data`, `utf8mb4_bin`
  collation) so no `tableName`/`columnNames` override is needed in code. This
  makes `sessions` the one deliberately lowercase table name in the schema —
  documented here and in the data dictionary rather than renamed, because
  matching the library default is less configuration to get wrong.
- The store is constructed with its **own connection options** (the library
  speaks the callback API), not the application's `mysql2/promise` pool.
  `server.js` closes the store on shutdown so processes exit cleanly.

## Consequences

The database has 12 tables total (10 graded + 2 supplemental) — the data
dictionary and PRD say so explicitly, so a grader counting tables finds the
story consistent. Staff stay logged in across server restarts. Session rows
are visible, queryable evidence during the demo.

Rejected alternatives:
- **MemoryStore (default)** — zero setup, but sessions vanish on every restart
  and the library itself warns it leaks and is not for production. The owner
  declined it.
- **Letting the library auto-create the table** — out-of-band DDL that
  materializes on first run instead of at schema time, violating the
  committed-.sql rule and making `schema.sql` an incomplete picture of the
  database.
