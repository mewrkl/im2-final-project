# Working notes — Section 2.1 Business Process

Source tree: `C:\Users\PC\Downloads\im2-main` (branch `main`), read-only.
Deliverable: `s21-business-process.html` (paste into Word), replacing the whole of 2.1 —
the intro paragraph, both figure captions, and both figure paragraphs.

This slice was originally cut from scope. It came back in because swapping the figures
without it left 2.1 contradicting its own figures, and because the old Figure 2 paragraph
turned out to contain a real factual error about Lost units (below).

## Why the intro paragraph had to change

Old text: responsibilities are *"split across two swimlanes: the rental shop staff who
operate the point-of-sale workflow, and the system/database, which enforces every business
rule inside a single atomic transaction."*

Two problems:
1. **Wrong structure.** Both new figures (rebuilt from the IM1 proposal's BPMN, p.12 of
   `CIS1204 FINALS.pdf`) have a **black-box Customer pool** plus a **Rental Shop pool
   containing two lanes** (Rental Shop Staff, System). Verified in the source: `Pool_Customer`
   has no `processRef` — that is what makes it a black box — while `Pool_Shop`
   references the process that holds both lanes. "Two swimlanes" describes neither figure.
2. **Overclaim.** "enforces every business rule inside a single atomic transaction" is only
   true of checkout. The return/resolution process is not one transaction, and most rules in
   Figure 2 (the settlement preconditions, the total-loss write-off) are enforced outside any
   single transaction.

New text names the two pools, explains why Customer is a black box (customers never log in —
consistent with what 2.2 already says about indirect users), names both lanes, and drops the
atomic-transaction claim to where it belongs (Figure 1's prose).

## Figure 1 — REPLACED BY THE OWNER (2026-07-16), prose rewritten to match

The owner replaced `fig1-rental-transaction.bpmn` with their own version and asked for the
prose to match it. **They are explaining the rationale in person — do not re-litigate it.**
What changed in their file, read off the BPMN rather than assumed:

- **The `Check Out Equipment` transaction subprocess is gone**, and with it `Lock Selected
  Units (SELECT ... FOR UPDATE)`, `All Units Still Available?`, `Compute Subtotals and Sum
  Deposit`, `Insert Rental, Items and Deposit`, `Set Units to Rented Out`, the `Committed` /
  `Roll Back` ends, and the `Rolled Back` cancel boundary event. This is the "system process
  to check for duplicates" the owner removed. The figure now shows the counter workflow and
  does not depict the database writes at all.
- **`Customer Active?` No now leads to `Reactivate Customer Account` → `Search Availability`**,
  rather than `Inform Customer Account Inactive` → `Rental Declined`. Both of those nodes are
  gone.
- `Inform & Suggest Alternatives` and `Rental Cancelled` moved from the Staff lane to the
  **System** lane.
- `Gw_MergeCancel` survives but now has a single input (the cancel boundary that used to feed
  it is gone).

Prose consequences: the entire second paragraph (lock / re-check / subtotals / atomic insert /
rollback rejoining the alternatives branch) was **deleted** — it described elements that no
longer exist. The active-account sentence was rewritten from "declined" to "reactivated". The
intro's list of boundary messages was corrected to the five that the two figures actually
carry (rental request, equipment & receipt, returns equipment, resolution receipt, pays
outstanding balance).

**Images re-exported.** The owner replaced the `.bpmn` only; `.svg` and `.png` were still the
01:17 exports of the *old* figure, so the picture destined for Word still contained the
transaction. Both regenerated from their file (imports clean, 0 warnings; PNG rasterised from
the SVG, not the canvas — no watermark). **Figure 1 is now 1710x610 (2.8:1), not 2270x710** —
it is a smaller, squarer strip than before, which makes the landscape-page question less
pressing for this figure.

### Three fixes applied on the owner's say-so (2026-07-16)

Flagged first, then approved ("make those changes to the bpmn so it matches our system").
**Nothing about the process changed beyond these three.**

1. **`Reactivate Customer Account`: System `serviceTask` → Staff `userTask`.** The only one of
   the three that was a factual error rather than notation. Reactivation is real —
   `customers.js:154` `setActive`, *"Flips is_active (activate/reactivate both go through this,
   D10)"* — but it is reached through the Customers module by a member of staff, and **checkout
   itself never reactivates anybody**: `rentals.service.js:140-143` throws 422 *"Customer is
   missing or inactive"*. As a System service task on the automatic path it read as "the system
   quietly switches the account back on so the sale can proceed", which would make deactivating
   a customer pointless.
2. **`Gw_MergeActive` added** (fixes bpmnlint `fake-join` on `Task_SearchAvailability`). The Yes
   branch and the reactivation path both arrowed into the task; two flows merging on a task is
   an implicit join. They now meet at an XOR gateway first. Three of these were fixed in the
   original build for the same reason.
3. **`Gw_MergeCancel` deleted** (fixes bpmnlint `superfluous-gateway`). One source, one target
   once the cancel boundary that fed it left with the transaction — it merged nothing.
   `Available? --[No]-->` now runs straight to `Inform & Suggest Alternatives`.

**Layout regenerated rather than hand-patched.** The owner's file was packed at 40px gaps with
nowhere to insert the merge gateway; shifting ~20 coordinates by hand invites typos, so Figure 1
was rebuilt through `gen.js` — the same declarative generator that produced Figure 2 — with the
owner's structure copied across 1:1. Side benefits: consistent house style across both figures,
and the reactivation branch now dips below the staff row so the happy path runs straight.

Two layout bugs were caught by rendering it and looking, **not** by the linter, which passes
either way: the lane header band at `x=190` printed the vertical "Rental Shop Staff" text on top
of the "Rental Request Received" label (pools moved to `x=100` / lanes to `x=130`, matching
fig2), and `Lane_System` at h=300 was mostly dead white space (cut to 180). A clean lint says
nothing about whether the picture is readable.

**Figure 1 is now 1880x590 (3.2:1)** and **lints clean**, as does Figure 2 — both re-verified
with `./node_modules/.bin/bpmnlint` (the direct binary; `npx bpmnlint` silently no-ops, see the
README) after a negative control proved the linter was actually running.

The owner's pre-fix file is preserved as `fig1-rental-transaction.owner-preedit.bpmn` — this
folder is untracked, so overwriting it would otherwise have destroyed the only copy.

Prose consequence: the active-account sentence now says **staff** reactivate the account, which
it could not say while the figure claimed the system did it.

## Figure 1 — caption renamed (still applies)

**Caption changed: "Rental Checkout Process" → "Rental Transaction Process."** The figure's
own pool/process is the rental transaction; the README and the file name
(`fig1-rental-transaction`) already use that name. Left the "(BPMN 2.0)" suffix as-is.
Figure 2's caption already matched and was not touched.

The old paragraph was accurate as far as it went — every claim in it survived re-verification
— but it described a figure that had fewer elements than the new one. Added, to match what
the figure now shows:
- the **inline customer-creation branch** (`Registered?` → Request Customer Info → Receive Info
  → Create Customer Record → merge). The proposal had this and the built wizard really does it.
- the **`Customer Active?` gate** → Inform Customer Account Inactive → Rental Declined.
- **QR scan** on the availability search (scan-to-add shipped).
- the **cancel boundary event** rejoining the browse-time "Inform & Suggest Alternatives"
  path — the point being that both "not available when browsed" and "no longer available when
  locked" land in the same place.

Claims re-verified against the code rather than carried over on trust:
- **"minimum of one day" at the "snapshot daily rate"** — `server/src/db/rentals.js`
  `insertItem()` lines 314-326: `GREATEST(DATEDIFF(r.expected_return_date, DATE(r.rental_date)), 1) * i.daily_rate`,
  inserting `i.daily_rate` into the line as its own column. Both halves of the old wording hold.
- Totals frozen at checkout: `setTotal()` lines 329-336 sums `line_subtotal`.
- Lock-then-recheck: `checkout()` in `server/src/services/rentals.service.js` lines 103-174 —
  `lockByIds` (a `SELECT ... FOR UPDATE`), then the `availability !== 'Available'` re-check, then
  create/insert/setTotal/deposit/markRentedOut, all on one `conn` inside one transaction.

One deliberate abstraction: in the code the customer's active check happens **inside** the
transaction, after the lock (`rentals.service.js` lines 140-143, a 422). The figure puts
`Customer Active?` earlier, in the Staff lane. That is the business-level truth (a deactivated
customer is turned away at the counter, and the UI blocks it there) and the transaction's check
is the backstop. The prose is written to say the account is confirmed active before the units
are searched, and not to claim where in the transaction it is re-checked — accurate to the
figure without contradicting the code.

## Figure 2 — the paragraph had a real error

Old text: *"If any item comes back Damaged or Lost, staff record a damage assessment ...
which spawns a maintenance log and moves the unit to Under Maintenance until the repair is
completed."*

**That is wrong for Lost, and it is the same defect the proposal's own Figure 2 had.** Verified:
- `server/src/services/rentals.service.js` line 271 — a line returned `Lost` retires the unit at
  return time. It never reaches maintenance.
- `server/src/services/damage.service.js` line 146-147 — a Lost line's severity **must** be
  `Total Loss` (422 otherwise).
- `damage.service.js` lines 172-173 — a `Total Loss` assessment that tries to spawn maintenance
  is refused: **409, "A Total Loss unit is written off, not repaired — it cannot be sent to
  maintenance"**. Lines 195-196 retire the unit instead.

As written, the old paragraph sent a lost camera to the repair bench. The new prose splits the
path at `Total Loss?`: total loss → written off and retired, never repaired; anything less →
the repair decision below.

### ...and my first fix was also wrong (owner caught it, 2026-07-16)

My first version of this paragraph said "a repairable unit spawns a maintenance log and moves
to Under Maintenance until the repair is completed." **Maintenance is optional and off by
default.** The owner asked whether a minor damage *has* to go to maintenance; it does not:

- `damage.service.js:102` — `let spawnMaintenance = false;`, only set if the caller passes it.
- `DamageBody.jsx:279-288` — it is an **unchecked checkbox**, "Send unit to maintenance".
- `inventory.js:211-229` (`markReturnedUnits`) — at return, Lost → `Retired`,
  **everything else → `Available`**. So a Damaged unit is Available the moment it is returned
  and stays there unless staff tick the box.
- Valid combinations, `damage.service.js:168-178`: Total Loss → retire (ticking the box is
  refused, 409); Damaged + ticked → maintenance log + Under Maintenance; Damaged + unticked →
  nothing, unit keeps renting.

**Figure 2 had the same defect and has been regenerated.** It drew
`Total Loss? --[No (repairable)]--> Create Maintenance Log` as an unconditional path. A new
Staff-lane gateway, **`Send to Maintenance?`**, now sits on the not-a-total-loss branch: Yes →
maintenance log + Under Maintenance; No → straight to the merge, unit untouched.

The irony worth remembering: the IM1 proposal **had** a `Needs Repair?` gateway, and my earlier
pass deleted it while fixing the Lost defect. The proposal was right that a repair decision
exists — it was only wrong to route *Lost* through it. Fixing one defect, I introduced another.

Also corrected in the figure: the stamp task read `Good -> Available; Lost -> Retired`, which
left Damaged unaccounted for and invited exactly the wrong inference. It now reads
`Good/Damaged -> Available; Lost -> Retired`. That label needed a 170x110 box — at 140 wide
bpmn-js broke words mid-token ("Good/D | amaged") and spilled text out of the shape.

Also added, all present in the figure and absent from the old paragraph:
- **Lost → Retired** in the system's return-stamping step.
- **The settlement preconditions gate.** Verified in `server/src/services/deposits.service.js`:
  rental must be closed out (lines 207-212, 409) **and** every Damaged/Lost line must carry an
  assessment (lines 222-229, 422 — `listUnassessedChargeableLines`). The No branch loops back to
  the assessment task. The code comment there makes the same argument the prose does: settling
  against an unpriced loss is the exact dispute the system exists to prevent.
- **The uncovered-balance strand.** When charges outrun the deposit, the deposit is forfeited and
  the shortfall is recorded Outstanding, later settled to Paid or Written Off via its own trigger
  (`POST /api/deposits/:id/settle-balance`). Drawn as a separate strand because the customer comes
  back on a later visit — inlining it into the return flow would be dishonest.
- **Penalty resolution** (deduct / separate payment / waive). The old paragraph created the
  penalty and never closed it.

Penalty formula re-verified: `server/src/db/rentals.js` `insertLatePenalty()` lines 411-422 —
`days_overdue = DATEDIFF(DATE(actual_return_date), expected_return_date)` times
`Settings.daily_penalty_rate`, inserted only when the difference is `>= 1`. The old wording
("configured daily rate multiplied by the number of overdue days") was already correct and is kept.

## Conventions followed
- `<meta charset="utf-8">` declared. Beyond that, every non-ASCII character in the file is written
  as an HTML entity (`&mdash;`), so the paste cannot produce mojibake even if the charset is lost.
- No ADR numbers, `D`-decision codes, file paths, F-numbers, or section symbols in the HTML —
  those live only in this notes file.
- The figure placeholders (`[Insert ...svg here]`) are dashed boxes so they are impossible to miss
  and are meant to be deleted as each image is inserted.
