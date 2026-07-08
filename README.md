# Photography Equipment Rental Management System

IM2 (CIS1204) implementation of the IM1 proposal: a locally deployable rental
system for a single-location Philippine photography-equipment rental SME —
serialized inventory, rental lifecycle, deposits, damage assessment,
maintenance, late penalties, and reporting. The MySQL database and its
referential integrity are the graded core; see `docs/prd/project.md` for the
full spec and `db/data-dictionary.md` for the schema reference.

## Prerequisites

- Node.js 20+ (LTS)
- MySQL **>= 8.0.16** (required so `CHECK` constraints are enforced, not
  silently parsed and ignored)

## Setup — database

1. Create the database:
   ```
   "C:\Program Files\MySQL\MySQL Server 8.4\bin\mysql.exe" -h 127.0.0.1 -u root -p -e "CREATE DATABASE photo_rental;"
   ```
2. Apply the schema:
   ```
   "C:\Program Files\MySQL\MySQL Server 8.4\bin\mysql.exe" --default-character-set=utf8mb4 -h 127.0.0.1 -u root -p photo_rental < db/schema.sql
   ```
3. Apply the seed data the same way:
   ```
   "C:\Program Files\MySQL\MySQL Server 8.4\bin\mysql.exe" --default-character-set=utf8mb4 -h 127.0.0.1 -u root -p photo_rental < db/seed.sql
   ```

**Important:** run these from **cmd.exe or Git Bash, not PowerShell** — always
pass `--default-character-set=utf8mb4` (the console's default codepage
otherwise mangles non-ASCII seed data, e.g. `ñ` in addresses, into literal `?`
bytes at insert time), and use `<` redirection rather than a PowerShell
`Get-Content | mysql.exe` pipe (PowerShell re-encodes the file for the child
process and corrupts the same data even with the flag set). See
`docs/notes/mysql-cli-utf8mb4.md`.

Both `schema.sql` and `seed.sql` are idempotent/re-runnable.

## Setup — configuration

From `server/`, copy the example environment file:

```
copy .env.example .env
```

- If your local MySQL `root` account has a password, set `DB_PASSWORD` in
  `.env` (the example assumes a passwordless local root).
- Optionally regenerate `GOV_ID_HASH_KEY` with a fresh random value:
  ```
  node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
  ```
  and paste the output in as `GOV_ID_HASH_KEY`.
- No `NODE_ENV` edit is needed — `.env.example` already defaults to
  `production`, which is what the next section runs.

## Build & run (production)

1. Build the client (from `client/`):
   ```
   npm install
   npm run build
   ```
2. Start the server (from `server/`):
   ```
   npm install
   npm start
   ```
3. Open `http://localhost:3000` and log in with one of the credentials below.

This single process serves both the API and the built SPA on port 3000.
Deep links (e.g. `http://localhost:3000/reports`) can be opened or refreshed
directly — the server falls back to the SPA for any non-API route.

## Development mode

For live-reloading the client during development, set `NODE_ENV=development`
in `server/.env`, then run the API and client in two separate terminals:

1. Start the API (from `server/`):
   ```
   npm install
   npm run dev
   ```
   Boots on `http://localhost:3000`; fails fast if `.env` is missing
   `GOV_ID_HASH_KEY` or the DB vars.
2. Start the client (from `client/`, separate terminal):
   ```
   npm install
   npm run dev
   ```
   Opens on `http://localhost:5173`, proxying `/api/*` to port 3000.
3. Open `http://localhost:5173` and log in with one of the credentials below.

## Login credentials (seed data)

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
/server  Express API — src/{routes,controllers,services,db,middleware,shared}
/client  React + Vite + Tailwind SPA — src/{pages,components,api}
/docs    PRD and project notes
```
