# mysql CLI on Windows silently mangles non-ASCII data without `--default-character-set=utf8mb4`

On Windows, applying `.sql` files via the `mysql` CLI **must** use
`--default-character-set=utf8mb4`, or non-ASCII seed data is silently mangled.

## What happened

Re-applying `db/schema.sql` + `db/seed.sql` through `mysql.exe` without the
flag let the console's codepage (cp850/cp1252, not UTF-8) mangle multi-byte
characters at insert time — e.g. Ana Reyes' address `Parañaque City` was
stored as `Para??aque City` (`HEX(address)` showed `3F3F` instead of the
correct UTF-8 `C3B1` for `ñ`). The `.sql` files themselves were already
correct UTF-8 (`SET NAMES utf8mb4;` at the top of `schema.sql`, tables
declared `utf8mb4`) — the corruption happened only in the CLI client's
character-set negotiation for that session, not in the files or the schema.

## Fix

Always pass `--default-character-set=utf8mb4` to `mysql.exe` when applying
`schema.sql`/`seed.sql` (or any `.sql` file with non-ASCII content):

```
mysql --default-character-set=utf8mb4 -h 127.0.0.1 -u root -p photo_rental < db/schema.sql
```

This flag is now included in the README's setup sequence
(`README.md` §Setup). Also added `charset: 'utf8mb4'` explicitly to the
`mysql2` pool config (`server/src/db/pool.js`) so the app's own connection
charset is never left to the driver's default handshake behavior.

## Second variant: PowerShell pipes re-mangle even with the flag

`Get-Content seed.sql | mysql.exe --default-character-set=utf8mb4 …` still
corrupts the data: PowerShell decodes the file to text and re-encodes it for
the child process using the console encoding, so the bytes reaching mysql are
already wrong before the charset flag can help. Feed the file as raw bytes —
use `<` redirection from **cmd.exe or Git Bash** (as the README shows), never
a PowerShell pipeline.
