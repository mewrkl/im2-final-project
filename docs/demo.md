# Live demo script

A rehearsed, run-it-verbatim walkthrough of the rental system, told as one
continuous story across all ten modules. Budget 12–15 minutes.

Everything here assumes a freshly seeded database (see "Act 0" below) —
run it once before rehearsing and once before the real demo.

---

## Act 0 — before the audience arrives

1. **Kill any stale server on port 3000.** In PowerShell:
   ```
   Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue |
     Select-Object -ExpandProperty OwningProcess -Unique |
     ForEach-Object { Stop-Process -Id $_ -Force }
   ```
2. **Reseed the database.** Follow the "Setup — database" steps in
   `README.md` (create database → `schema.sql` → `seed.sql`). Run them
   exactly as written there — same terminal, same `--default-character-set`
   flag, same `<` redirection. If the database already exists (any reseed
   or re-run), skip the create-database command and run only the
   `schema.sql` and `seed.sql` redirect commands.
3. **Build and start the app.**
   ```
   cd client
   npm run build
   cd ../server
   npm start
   ```
   Before starting, confirm `server/.env` has `NODE_ENV=production` (this
   is the `.env.example` default — see the README's "Setup — configuration"
   section).
4. Open `http://localhost:3000` in the browser you'll present from.
5. Open a **second window** with a `mysql` prompt against the project
   database — it's used once, in Act 6:
   ```
   "C:\Program Files\MySQL\MySQL Server 8.4\bin\mysql.exe" -h 127.0.0.1 -u root -p photo_rental
   ```
6. Keep this credentials table within reach:

   | Username | Password | Role | Notes |
   |---|---|---|---|
   | `admin` | `admin123` | Administrator | active |
   | `jcruz` | `staff123` | Staff | active |
   | `rdela` | `staff123` | Staff | **inactive** — login should be blocked |

---

## The story

### 1. Login & role-based access

*Proves: staff and administrators see different navigation; access control is enforced.*

1. On the login screen, sign in as `jcruz` / `staff123`.
2. Point out the sidebar: Dashboard, Customers, Inventory, Categories,
   Rentals, Deposits, Penalties, Maintenance — no Reports, Staff, or
   Settings.
3. Click **Logout**.
4. Sign in as `admin` / `admin123`.
5. Point out the sidebar now has an extra "Administration" group: Reports,
   Staff, Settings.

**What the audience just saw:** the same login screen, two different
navigation menus — access to reports, staff accounts, and system
configuration is gated by role.

### 2. Settings — the configurable penalty rate

*Proves: the late-penalty rate is admin-editable, not hardcoded.*

1. Click **Settings** in the sidebar.
2. Point at the **Daily penalty rate** field: **₱150.00**. Say "remember
   this number — we'll see it charged automatically in a few minutes."
3. Leave it unchanged and move on (no need to save).

**What the audience just saw:** the number that later drives the late-fee
math lives in a database table an administrator can edit, not in code.

### 3. Customers — registration with masked government ID

*Proves: government ID is stored masked, never in full.*

1. Click **Customers** in the sidebar, then **New Customer**.
2. Fill in:
   - First name: `Miguel`
   - Last name: `Bautista`
   - Phone: `09171112233`
   - Email: `miguel.bautista@example.com`
   - Address: (leave blank)
   - Gov-ID type: **Driver's License**
   - Gov-ID number: `N01-23-456789`
3. Click **Save**.
4. Point at the new row's Gov-ID column: it reads **Driver's License
   ••••6789** — the full number that was just typed is gone from the
   screen and never touches the database.

**What the audience just saw:** government ID is captured once,
in-flight, and stored as type + last 4 digits only — never the full
number.

### 4. Categories + Inventory — a new serialized unit

*Proves: every unit's serial number is unique and enforced at the database
level, with a friendly error instead of a crash.*

1. Click **Inventory** in the sidebar, then **New Unit**.
2. Fill in:
   - Category: **Lighting Equipment**
   - Serial number: `GDAD200-008` *(this is deliberately a serial that
     already exists in the seed data)*
   - Model: `V1 Pro Round Head Flash`
   - Brand: `Godox`
   - Daily rate: leave the auto-filled **400.00**
   - Deposit: `3500.00`
3. Click **Save** → a red error appears under Serial number: **"A unit
   with this serial number already exists"**
4. Change the serial number to `GDV1PRO-015` (unique) and click **Save**
   again → the unit is created with status **Available**.

**What the audience just saw:** the database's `UNIQUE` constraint on
serial numbers is real — a duplicate is rejected with a clean message, not
a crash, and a corrected retry succeeds.

### 5. Checkout — New Rental (5 steps)

*Proves: multi-item checkout, deposit auto-summing, minimum-1-day billing,
and the availability flip — all in one transaction.*

1. Click **Rentals** in the sidebar, then **New Rental**.
2. **Customer** step: search for `Bautista`, select **Miguel Bautista**,
   click **Next**.
3. **Units** step: check the new **GDV1PRO-015** (Godox) row, then check
   the **NK-Z6M3-003** (Nikon Z6 III) row — in that order, so the Godox
   unit becomes line 1 and the Nikon becomes line 2. Click **Next**.
4. **Dates & payment** step: set Expected return date to **today**, set
   Deposit method to **Cash**. Point out the deposit is auto-summed to
   **₱16,500.00** (₱3,500 + ₱13,000) — leave it unoverridden. Click
   **Next**.
5. **Confirm** step: click **Confirm & check out**.

Both units flip to **Rented Out** on the Inventory page.

**What the audience just saw:** one rental, two lines, one deposit, one
database transaction — and because the expected return date is today, the
system bills the minimum 1 day per line (₱400 + ₱1,000 = ₱1,400 total).

### 6. Overdue flip — live, via SQL

*Proves: "Overdue" is a system-computed state, not something staff sets by
hand.*

The rental id is visible in the page header ("Rental #**<id>**") and in
the URL (`/rentals/<id>`) after Act 5's checkout — note it down, it's used
below, again in Acts 7–9, and once more in Act 11. On a freshly reseeded
database it is `31` (the seed occupies ids 1–30), but **read it off the
screen every time rather than trusting that number** — it moves whenever the
seed grows. The SQL below rewrites whichever rental you name, so pointing it
at a seeded id would silently corrupt an unrelated record and leave the
overdue flip with nothing to show.

1. Switch to the second, `mysql`-prompt window and run (replacing `<id>`).
   A real rental can't be created already overdue — checkout blocks past
   dates — so this simulates a few days passing by pushing both the rental
   date and the expected return date into the past together:
   ```sql
   UPDATE Rentals
   SET rental_date = DATE_SUB(NOW(), INTERVAL 5 DAY),
       expected_return_date = DATE_SUB(CURDATE(), INTERVAL 2 DAY)
   WHERE rental_id = <id>;
   ```
2. Back in the browser, click **Rentals** in the sidebar to refresh the
   list.
3. Point out the rental's status is now **Overdue**, and switch to the
   **Overdue** tab to show it listed there with **2** days overdue.

**What the audience just saw:** nobody clicked a button to mark this
rental overdue — the system flips it on read because it's still out past
its expected return date. The billed total from Act 5 (₱1,400.00) doesn't
change — it was locked in at checkout — only the lateness gets charged,
and only through the penalty in the next act.

### 7. Return — late (4 steps)

*Proves: a late return always resolves to "Returned" (never stuck
"Overdue"), and a penalty is recorded automatically from the rate seen in
Act 2.*

1. Open **Rental #<id>** (click it from the Rentals list) and click
   **Process return**.
2. Leave line 1 (Godox flash) at its default return condition, **Good**.
3. Set line 2 (Nikon Z6 III) to **Damaged**.
4. Click **Confirm return**.

**What the audience just saw:** the rental's status is now **Returned**
(never left sitting in "Overdue"), and a **Pending** late penalty was
recorded for **2 days × ₱150.00 = ₱300.00** — the rate from Act 2, applied
without anyone typing it. The Godox unit, returned Good, is already back to
**Available**. Notice where the app has put us: not back on the rental page
to work out for ourselves what still needs doing, but in a settlement
walkthrough that names the outstanding work itself — starting with the
camera that came back damaged.

### 8. Settlement — pricing the damage

*Proves: the app names what a return leaves outstanding, and a damage
assessment can spawn a maintenance job.*

1. The walkthrough opened on **Damage**, showing the Nikon Z6 III — the one
   line that came back damaged. Point at the stepper: **Damage → Penalty →
   Deposit**, built from what this rental actually needs, nothing else.
2. Fill in:
   - Severity: **Moderate**
   - Description: `Sensor unit visibly scratched, needs inspection`
   - Repair cost: `1200.00`
   - Charge to customer: `800.00`
   - Check **Send unit to maintenance**
3. Click **Record damage** → the Nikon flips to **Under Maintenance**, and
   the walkthrough moves itself on to **Penalty**.

**What the audience just saw:** two different numbers, kept apart on
purpose — ₱1,200.00 is what the repair will cost the shop, ₱800.00 is what
the customer is charged, and only the second one ever reaches the deposit.
The same record also opened a maintenance job and pulled the unit out of
circulation on its own. And nothing had to be remembered: the walkthrough
knew a penalty was still pending and went there next.

### 9. Deposits + Penalties — the money close (5 steps)

*Proves: the full deposit lifecycle, and the refund suggestion that nets
out the penalty and the damage charge.*

1. The walkthrough is on **Penalty**, showing the ₱300.00 from Act 7. Leave
   the action on **Resolve**, set Resolution method to **Deposit
   Deduction**, and click **Resolve penalty** → it moves on to **Deposit**.
2. Read the suggestion out loud: Deposit amount ₱16,500.00 − Penalty due
   ₱300.00 − Damage charges ₱800.00 = **Suggested refund ₱15,400.00**.
3. Point out that **Partial Refund** is already chosen and the refund
   amount pre-filled at **₱15,400.00** — and that **Full Refund** is
   greyed out, because ₱1,100.00 of charges stand against this rental.
4. Set Refund method to **Cash**.
5. Click **Resolve deposit**.

**What the audience just saw:** the penalty resolved by deducting from the
deposit, and the deposit itself resolved to a Partial Refund whose amount
the system computed — deposit minus penalty minus damage — with a human
still clicking "confirm." The order was not left to memory either: the
penalty had to be decided first, because a refund worked out against a
penalty that might still be waived would be wrong the moment it was.

### 10. Maintenance — closing the repair

*Proves: completing a maintenance log flips the unit's availability back
automatically, closing the lifecycle opened in Act 8.*

The money is settled and the customer has gone, but the shop is one unit
short — that camera is still out of circulation. In a real week this act
happens days later, when the repair actually comes back.

1. Click **Maintenance** in the sidebar and open the new log (Nikon Z6 III,
   type **Corrective**, status **Scheduled**).
2. Click **Mark completed**.
3. Click **Inventory** in the sidebar → the Nikon Z6 III is back to
   **Available**.

**What the audience just saw:** the unit's availability moved through the
whole lifecycle without anyone setting it by hand — into maintenance when
the damage was recorded, back to Available when the job was closed. Note
what did *not* have to happen: the deposit did not wait for the repair.
The customer's money was settled at the counter; the equipment's own
schedule runs separately.

### 11. Reports

*Proves: the five admin-only operational reports, and that today's demo
activity shows up in them immediately.*

1. Click **Reports** in the sidebar (Rental History tab is open by
   default, filtered to the last 90 days — which includes today).
2. Point out **Rental #<id>**, its customer (Miguel Bautista), its
   Returned status, and its deposit's Partial Refund — all from the last
   few minutes.
3. Click the **Penalty Collection** tab and point out the ₱300.00
   penalty, Resolved / Deposit Deduction.
4. Click the **Equipment Utilization** tab and point out the bar chart —
   the Godox and Nikon units just rented now show up with revenue.

**What the audience just saw:** the same data just created by hand, five
minutes ago, already summarized across all five reports — nothing needs a
separate export or nightly job.

---

## Closing notes

- **If something breaks live:** reseed and restart is under 2 minutes —
  repeat Act 0, steps 1–4. The seed data alone already contains every
  lifecycle state this script demonstrates (active, overdue, returned
  on-time, returned late, returned damaged, a lost item written off at its
  replacement cost, a returned rental still awaiting settlement, all four
  deposit resolutions, a waived penalty, and a maintenance history) — worst
  case, narrate over the seed data instead of the live actions.
- **If you click out of the settlement walkthrough mid-flow** (a stray
  sidebar click in Acts 8–9, or **Skip for now**): nothing is lost. Open
  **Rental #<id>** and click **Settle** to re-enter — the walkthrough
  rebuilds itself from whatever is still outstanding, so it picks up exactly
  where you left off rather than starting again.
- **If the panel asks what happens when the loss costs more than the
  deposit** (the memory card, rental 6): open **Deposits → rental 6**. The
  card's ₱6,500.00 replacement charge outran the ₱5,000.00 held, so the
  deposit was forfeited in full and the remaining **₱1,500.00 is recorded as
  Outstanding** against the customer — settled later as *Paid* or *Written
  Off*. The Deposit Summary report totals it under **Still owed**. The point
  to make: the refund floors at zero, so the balance is recorded as its own
  fact rather than as a negative refund, and it does not vanish.
- **After any rehearsal or the real demo:** reseed the database again
  (Act 0, step 2) to restore the canonical state before the next run —
  since the database already exists at this point, that reseed only needs
  the `schema.sql` and `seed.sql` redirect commands, not the
  create-database command.
