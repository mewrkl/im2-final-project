# Photography Equipment Rental Management System

IM2 (CIS1204) implementation of the IM1 proposal: a locally deployable rental
system for a single-location Philippine photography-equipment rental SME —
serialized inventory, rental lifecycle, deposits, damage assessment,
maintenance, late penalties, and reporting. The MySQL database and its
referential integrity are the graded core; see `docs/prd/project.md` for the
full spec and `db/data-dictionary.md` for the schema reference.

## Prerequisites

- Node.js (LTS)
- MySQL **>= 8.0.16** (required so `CHECK` constraints are enforced, not
  silently parsed and ignored)

## Setup (tested)

1. Create the database:
   ```
   "C:\Program Files\MySQL\MySQL Server 8.4\bin\mysql.exe" -h 127.0.0.1 -u root -p -e "CREATE DATABASE photo_rental;"
   ```
2. Apply the schema:
   ```
   "C:\Program Files\MySQL\MySQL Server 8.4\bin\mysql.exe" --default-character-set=utf8mb4 -h 127.0.0.1 -u root -p photo_rental < db/schema.sql
   ```
   **PowerShell note:** `<` input redirection isn't supported by
   `mysql.exe` in PowerShell — pipe the file in instead:
   ```
   Get-Content db/schema.sql | & "C:\Program Files\MySQL\MySQL Server 8.4\bin\mysql.exe" --default-character-set=utf8mb4 -h 127.0.0.1 -u root -p photo_rental
   ```
3. Apply the seed data the same way:
   ```
   Get-Content db/seed.sql | & "C:\Program Files\MySQL\MySQL Server 8.4\bin\mysql.exe" --default-character-set=utf8mb4 -h 127.0.0.1 -u root -p photo_rental
   ```

**Important:** always pass `--default-character-set=utf8mb4` on Windows — the
console's default codepage (cp850/cp1252) otherwise mangles non-ASCII seed
data (e.g. `ñ` in addresses) into literal `?` bytes at insert time, even
though the `.sql` files themselves are correct UTF-8. See
`docs/notes/mysql-cli-utf8mb4.md`.

Both `schema.sql` and `seed.sql` are idempotent/re-runnable.

## Dev login credentials (seed data)

| Username | Password | Role | Notes |
|---|---|---|---|
| `admin` | `admin123` | Administrator | active |
| `jcruz` | `staff123` | Staff | active |
| `rdela` | `staff123` | Staff | **inactive** — login should be blocked |

Passwords are bcrypt-hashed (cost 10) in `db/seed.sql`; these plaintext values
are for local development/testing only.

## Repo layout

```
/db      schema.sql, seed.sql, data-dictionary.md, queries/ (5 named report SQL files)
/server  Express API (not yet built)
/client  React + Vite + Tailwind SPA (not yet built)
/docs    PRD and project notes
```

`server/` and `client/` are not yet built — this stage of the project covers
the database schema, seed data, report queries, and documentation only.
