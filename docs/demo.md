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
5. **Pre-clear the camera permission prompt.** Act 5 opens a scan modal
   that Chrome will ask camera permission for, even though the modal also
   has an always-visible manual serial field that needs no camera. Open
   **Rentals → New Rental → Units step → Scan** once now, grant or dismiss
   the permission prompt, then close the modal — so it doesn't pop up as a
   surprise in front of the audience.
6. Open a **second window** with a `mysql` prompt against the project
   database — it's used once, in Act 6:
   ```
   "C:\Program Files\MySQL\MySQL Server 8.4\bin\mysql.exe" -h 127.0.0.1 -u root -p photo_rental
   ```
7. Keep this credentials table within reach:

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
6. You're already looking at it — logging in lands on the **Dashboard**, the
   app's home page. Point out the five stat tiles across the top: **Active
   rentals**, **Overdue**, **Available units**, **Held deposits** (a ₱ total),
   and **Outstanding balances**. Say that every tile is a link — clicking
   "Overdue" jumps straight to Rentals pre-filtered to Overdue, "Held
   deposits" to Deposits pre-filtered to Held, and so on. Below the tiles,
   point out the three tables — **Active rentals**, **Due today**,
   **Overdue** — updating from the same data live.

**What the audience just saw:** the same login screen, two different
navigation menus — access to reports, staff accounts, and system
configuration is gated by role. And the page both roles land on first is a
live operational summary, not an empty shell — five numbers that are each a
shortcut into the exact list behind them.

### 2. Settings — the configurable penalty rate

*Proves: the late-penalty rate is admin-editable, not hardcoded.*

1. Click **Settings** in the sidebar.
2. Point at the **Daily penalty rate** field: **₱150.00**. Say "remember
   this number — we'll see it charged automatically in a few minutes."
3. Leave it unchanged and move on (no need to save).
4. Scroll down to **Shop identity**, labeled "Shown on printable receipts."
   It's already filled in from the seed — **GGF Rentals**, 210 Aguirre Ave,
   BF Homes, Parañaque City, (02) 8234-5678. Don't retype it, just point at
   it and say it'll reappear verbatim on a printed receipt in a few minutes.

**What the audience just saw:** the number that later drives the late-fee
math lives in a database table an administrator can edit, not in code — and
so does the shop's own name and address, which is why a receipt can carry
them without anyone hardcoding a letterhead.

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
5. Click the row reading **Bautista, Miguel** to open his customer detail page
   (`/customers/<id>`).
6. Point at **Gov-ID on file** in the detail header: it still reads
   **Driver's License ••••6789** — the masking isn't just a list-view trick,
   it's what the record actually holds. Point at the empty **Rental
   history** table below it too — say it'll fill in within the next couple
   of minutes, once he checks out.

**What the audience just saw:** government ID is captured once,
in-flight, and stored as type + last 4 digits only — never the full
number, and that holds on every screen that shows it, not just the one it
was typed into.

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

### 5. Checkout — New Rental (5 script steps below — the wizard itself has 4: Customer, Units, Dates & payment, Confirm)

*Proves: multi-item checkout, deposit auto-summing, minimum-1-day billing,
and the availability flip — all in one transaction.*

1. Click **Rentals** in the sidebar, then **New Rental**.
2. **Customer** step: search for `Bautista`, select **Miguel Bautista**,
   click **Next**.
3. **Units** step: check the new **GDV1PRO-015** (Godox) row first, so it
   becomes line 1. Then click **Scan** (next to Add unit) to open the
   scanner modal — no camera needed, it has an always-visible **Serial
   number** field that doubles as a target for a USB scanner gun. Type
   `GDV1PRO-015` (the unit already added) and click **Look up** → a red
   error reads **"GDV1PRO-015 is already added."**, and the modal stays
   open. Now type `NK-Z6M3-003` and click **Look up** → it resolves, adds
   as line 2, and the modal closes on its own. Click **Next**.
4. **Dates & payment** step: set Expected return date to **today**, set
   Deposit method to **Cash** — leave the **Reference no.** field blank
   (it's Optional for Cash, required only for GCash). Point out the deposit
   is auto-summed to **₱16,500.00** (₱3,500 + ₱13,000) — leave it
   unoverridden. Click **Next**.
5. **Confirm** step: click **Confirm & check out**.

Both units flip to **Rented Out** on the Inventory page.

**What the audience just saw:** one rental, two lines, one deposit, one
database transaction — and because the expected return date is today, the
system bills the minimum 1 day per line (₱400 + ₱1,000 = ₱1,400 total).
The scan step also proved the same two rules apply whether a unit is
checked from the list or scanned in: it can't be added twice, and it has
to actually be Available — a scanned serial skips the step's own search
filter, so the app checks both by hand instead of trusting the filter to
have already done it.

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
4. Click **Dashboard** in the sidebar. Point at the **Overdue** stat tile —
   the seed data already has a few overdue rentals sitting in its red alert
   state, and the count just went up by one. Scroll to the Dashboard's own
   **Overdue** table and point out Rental #<id> listed there too, carrying
   the same **2d** day count next to its status badge.

**What the audience just saw:** nobody clicked a button to mark this
rental overdue — the system flips it on read because it's still out past
its expected return date, and that read happens wherever the rental shows
up, Dashboard included, not just on the Rentals page. The billed total
from Act 5 (₱1,400.00) doesn't change — it was locked in at checkout —
only the lateness gets charged, and only through the penalty in the next
act.

### 7. Return — late (4 script steps below)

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
   - Severity: **Minor**
   - Description: `Sensor unit visibly scratched, needs inspection`
   - Repair cost: `1200.00`
   - **Charge to customer** is not a field you type — on a priced unit it's
     a read-only figure the app computes from the unit's replacement cost.
     The moment you pick **Minor** it shows **₱12,500.00**, with the caption
     **"Minor — 10% of ₱125,000.00 replacement cost"** underneath. (Only an
     Administrator sees an "Override computed charge" checkbox; a Staff
     presenter cannot and need not touch the number.)
   - Check **Send unit to maintenance**
3. Click **Record damage** → the Nikon flips to **Under Maintenance**, and
   the walkthrough moves itself on to **Penalty**.

**What the audience just saw:** two different numbers, kept apart on
purpose — ₱1,200.00 is what the repair will cost the shop (a figure staff
still enter), while ₱12,500.00 is what the customer is charged, and that
one the app computed itself as a fixed percentage of the unit's
replacement cost rather than leaving it to a typed guess. Only the second
number ever reaches the deposit. The same record also opened a maintenance
job and pulled the unit out of circulation on its own. And nothing had to
be remembered: the walkthrough knew a penalty was still pending and went
there next.

### 9. Deposits + Penalties — the money close (5 script steps below)

*Proves: the full deposit lifecycle, and the refund suggestion that nets
out the penalty and the damage charge.*

1. The walkthrough is on **Penalty**, showing the ₱300.00 from Act 7. Leave
   the action on **Resolve**, set Resolution method to **Deposit
   Deduction**, and click **Resolve penalty** → it moves on to **Deposit**.
2. Read the suggestion out loud: Deposit amount ₱16,500.00 − Penalty due
   ₱300.00 − Damage charges ₱12,500.00 = **Suggested refund ₱3,700.00**.
3. Point out that **Partial Refund** is already chosen and the refund
   amount pre-filled at **₱3,700.00** — and that **Full Refund** is
   greyed out, because the screen itself says "Full Refund is unavailable —
   this rental carries ₱300.00 in penalty and ₱12,500.00 in damage
   charges" — ₱12,800.00 between the two, by the presenter's own
   arithmetic, still comfortably under the ₱16,500.00 deposit so the refund
   stays positive.
4. Set **Method** to **Cash**, and leave the **Reference no.** field blank
   (Optional for Cash).
5. Click **Resolve deposit** → the walkthrough shows **Settlement
   complete** — "Nothing is outstanding on this rental." Click **← Back
   to rental**.
6. On **Rental #<id>**, click **Print receipt** (top right, next to the
   total).

Read the printed page top to bottom: the shop identity from Act 2 (**GGF
Rentals**, its address, its phone) as the letterhead; Rental #<id>,
Returned, the masked gov-ID; the two line items and their subtotals
totaling ₱1,400.00; the Deposit section showing ₱16,500.00 Cash; then a
**Settlement** block with the return condition per line (Good / Damaged),
the **Late penalty** line — "2 day(s) overdue × ₱150.00/day = ₱300.00" —
the **Damage charges** line for the Nikon (₱12,500.00, the description, and
"Repair cost: ₱1,200.00" underneath it), and the **Deposit resolution**
line: ₱16,500.00 − ₱300.00 (penalty) − ₱12,500.00 (damage) = **₱3,700.00**.

**What the audience just saw:** the penalty resolved by deducting from the
deposit, and the deposit itself resolved to a Partial Refund whose amount
the system computed — deposit minus penalty minus damage — with a human
still clicking "confirm." The order was not left to memory either: the
penalty had to be decided first, because a refund worked out against a
penalty that might still be waived would be wrong the moment it was. And
the receipt is the same story told once more, end to end, on one printable
page — every number on it traces back to something this act or the two
before it just did.

### 10. Maintenance — closing the repair

*Proves: completing a maintenance log flips the unit's availability back
automatically, closing the lifecycle opened in Act 8.*

The money is settled and the customer has gone, but the shop is one unit
short — that camera is still out of circulation. In a real week this act
happens days later, when the repair actually comes back.

1. Click **Maintenance** in the sidebar and open the new log (Nikon Z6 III,
   type **Corrective**, stage **Scheduled · 1 of 6**).
2. Pause on the **Progress** tracker at the top of the modal. It reads like
   a parcel tracker: the stage the job is on, how far through the pipeline
   that is, and beneath it a stamped history — who booked the job, when,
   and why. Point out that the estimate reads **₱1,200.00** and the actual
   cost is still blank: nobody has paid for this repair yet.
3. Click **Move to Diagnosing**, then again through **Awaiting Parts** and
   **In Progress**, adding a short note at a step or two. Each move stamps
   a new line on the tracker with your name and the time — the history is
   append-only, so the record of a job cannot be quietly rewritten.
4. Click **Mark completed**. The **Actual cost** box is pre-filled with the
   ₱1,200.00 estimate — leave it, or nudge it to make the point that the
   quote and the bill are two different facts and the system keeps both.
5. Click **Inventory** in the sidebar → the Nikon Z6 III is back to
   **Available**.

**What the audience just saw:** the unit's availability moved through the
whole lifecycle without anyone setting it by hand — into maintenance when
the damage was recorded, back to Available when the job was closed. Note
what did *not* have to happen: the deposit did not wait for the repair.
The customer's money was settled at the counter; the equipment's own
schedule runs separately.

**If asked "why six stages?"** — because a status column answers "is this
open", not "where is this". A unit sitting in the workshop for a week reads
identically on day one and day six under three statuses. **If asked about
cancelling** — a job called off is not a job completed; `Cancelled` is
terminal, requires a reason, and releases the unit without ever claiming a
repair happened or a peso was spent.

### 11. Reports

*Proves: the four admin-only operational reports, and that today's demo
activity shows up in them immediately.*

1. Click **Reports** in the sidebar (Rental History tab is open by
   default, filtered to the last 90 days — which includes today).
2. On **Rental History**, point out **Rental #<id>**, its customer (Miguel
   Bautista), its status reading **Completed** — the settled state the app
   derives from the deposit rather than the raw "Returned" — and its
   deposit's **Partial Refund**, all from the last few minutes.
3. Click the **Equipment Performance** tab. This one report answers "is a
   unit worth keeping?": the per-category bar chart pairs **Revenue**
   against **Upkeep**, and the per-unit table below shows the Godox and
   Nikon just rented with their times-rented and revenue next to any repair
   upkeep, plus a **Net** column that subtracts one from the other. The
   Nikon carries the **₱1,200.00** repair Act 10 just completed in its
   Upkeep column, so its Net is revenue minus that repair — a keep-or-sell
   signal, not a per-rental profit (the note under the table says why:
   revenue counts rentals that *started* in range, upkeep counts repairs
   *completed* in it). The Sony lens's still-open **₱2,400.00** estimate
   contributes nothing here — upkeep counts only the actual cost of
   completed repairs, never a forecast.
4. Click the **Recovery** tab — deposits and penalties in one view, since
   both are money owed to or withheld from customers. In the **Deposits**
   section, point at the **Still owed** stat tile: this is where rental 6's
   **₱1,500.00** shortfall lives, broken out per status below in the
   **Forfeited** row's own **Still owed** column. In the **Penalties**
   section beneath it, point out today's **₱300.00** penalty, **Resolved /
   Deposit Deduction**, in both the by-status rollup and the detail table.
   (Each section names its own date basis — deposits by rental date,
   penalties by date assessed — because one date range covers two clocks.)
5. Click the **Revenue** tab. Point out the period bar chart and the
   **Group by** selector (Day / Week / Month / Year); today's checkout
   revenue shows in the current period, and the first and last bars are
   flagged as partial when a period falls only half inside the range.
6. Click **Download CSV** — it saves the current tab's rows to a file, no
   server round trip beyond what's already on screen.
7. Click **Print** (or **Save as PDF**) — point out that the output carries
   a masthead (shop identity from Act 2, which report this is, the exact
   date range and filters it was run with) that only appears on the printed
   page, not on screen.

**What the audience just saw:** the same data just created by hand, a few
minutes ago, already summarized across all four reports, exportable to CSV
or PDF, and printable with its own filter-scoped masthead — nothing needs a
separate export tool or a nightly batch job to get there.

### 12. If time permits / if asked — four more corners of the app

*Optional. The story above is a complete 12–15 minute arc on its own —
only open this if there's time left or a panelist asks about one of these
by name.*

1. **QR label sheet.** Click **Inventory** in the sidebar, then **Print
   labels** (top right) → `/inventory/labels`. Each unit gets a small
   printable card: a QR code, its serial number, its brand/model. Say this
   is the other half of Act 5's scan step — a label printed here is exactly
   what a USB scanner gun or a phone camera reads back at checkout.
2. **Blocked login.** Click **Logout**. Try to sign in as `rdela` /
   `staff123` (the inactive staff account from the Act 0 credentials
   table) → the same **"Invalid username or password"** error as a wrong
   password. Say that's deliberate, not a missing feature: the login
   endpoint gives one identical error for an unknown username, a wrong
   password, and an inactive account, so a failed login never confirms
   which one it was. Sign back in as `admin` / `admin123` afterward.
3. **Staff.** Click **Staff** in the sidebar (admin-only). Point out Rosa
   Dela Cruz sitting under the collapsed **Inactive staff** disclosure —
   the account that just got blocked above. Point out every other row has
   a **Deactivate** button except your own, which reads "You can't change
   your own access."
4. **Self-service change password.** Click **Change password** in the
   sidebar's account footer (bottom left, under your name and role) — say
   it's reachable by both Staff and Administrator, not gated behind the
   admin-only Settings page. Close the modal without submitting.
5. **Categories' default daily rate.** Click **Categories** in the
   sidebar. Point at **Lighting Equipment**'s **Daily rate**: ₱400.00 —
   the exact number that auto-filled in Act 4 when a new unit was created
   in that category. Say this is the cause the earlier act only showed the
   effect of: a category's default daily rate prefills new units, though
   each unit can still be given its own rate at creation.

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
  Off*. The **Recovery** report's Deposits section totals it under **Still owed**. The point
  to make: the refund floors at zero, so the balance is recorded as its own
  fact rather than as a negative refund, and it does not vanish.
- **After any rehearsal or the real demo:** reseed the database again
  (Act 0, step 2) to restore the canonical state before the next run —
  since the database already exists at this point, that reseed only needs
  the `schema.sql` and `seed.sql` redirect commands, not the
  create-database command.
