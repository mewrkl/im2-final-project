# Section 2.5 notes — Functional Requirements table revision

Working notes only, not for submission. Codebase reference: `im2-main`, branch
`main`, HEAD `87379b6` (2026-07-15). No file in that tree was modified.

> **Renumbered 2026-07-16: this is now Table 8, not Table 13.** The old number assumed 2.4
> ran to Table 12. The rebuilt 2.4 ends at Table 7, so this table moves up to 8 and
> everything after it in the document shifts by five. The caption in
> `s25-functional-requirements.html` has been updated; the README carries the full
> renumbering map. Mentions of "Table 13" below are historical and mean this table.

> **Decided 2026-07-16: no Input Validation row.** The open call flagged at the bottom of
> this file was put to the owner and declined — wrong grain, as suspected. Left out
> deliberately, not by oversight.

## Rows ADDED

| New requirement | Module | Evidence |
|---|---|---|
| Rental Search, Filtering, and Pagination | Rental Transaction Management | `client/src/pages/Rentals.jsx:65,68,75-76,116-149` (useSearchParams for `search`/`status`, `usePaginatedList` with `persist: true`); server side `server/src/services/rentals.service.js:41-51` (`list({status, customer, search, page, pageSize})`) |
| Outstanding Balance Settlement | Deposit Management | schema: `db/schema.sql:177-203` (`Deposits.uncovered_amount`, `uncovered_status`, `chk_deposit_uncovered_pair`); service: `server/src/services/deposits.service.js:258-283` (`settleBalance`); route: `server/src/routes/deposits.js:18` (`POST /:id/settle-balance`) |
| Settlement precondition sentence added to Deposit Resolution row | Deposit Management | `server/src/services/deposits.service.js:25` (`RESOLVABLE_RENTAL_STATUSES = ['Returned', 'Cancelled']`), `:207-212` (409 if rental not closed out), `:222-229` (422 if any Damaged/Lost line unassessed) |
| Total-Loss Write-Off | Damage Assessment | `server/src/services/damage.service.js:172-174` (409: "A Total Loss unit is written off, not repaired — it cannot be sent to maintenance"); retirement itself at `:195-197` |
| Last-Administrator Safeguard | User Account Management | `server/src/services/staff.service.js:73,94-107` (comment + 422 "At least one active Administrator must remain"); lock helper `server/src/db/staffUsers.js:132-145` (`lockActiveAdminIds`, `FOR UPDATE`) |
| Sentence on replacement-cost prefill added to Damage Documentation row | Damage Assessment | `client/src/components/DamageBody.jsx:33-39` (suggested charge prefilled from `line.replacement_cost` only when it is a positive value); confirmed by `client/src/components/DamageModal.test.jsx:129-134` |
| Print-ready layout clause added to Operational Reports row | Reporting and Administration | `client/src/pages/Reports.jsx:96-158` (`print:hidden` chart / `print:table` figures table pairing), `:485-489` (`handlePrint` → `window.print()`), `:601` (Print button) |
| Filter round-trip / active-inactive clause added to Customer Search row | Customer Management | `client/src/pages/Customers.jsx:38,42-51,73-86` (`useSearchParams`, `?search=`, `?active=`, `isActive` passed into `listCustomers`) |
| Search clause added to Staff Account Administration row | User Account Management | `client/src/pages/Staff.jsx:36,45-46,57-58,65-82` (`useSearchParams`, `?search=`, `listStaff({..., search: searchFilter})`) |

## Rows CHANGED (fixed wording)

| Row | Old wording | New wording | Evidence |
|---|---|---|---|
| Serialized Inventory Tracking | "...daily rate, replacement value, condition notes..." | "...daily rate, deposit amount, replacement cost, condition notes..." | Column is `replacement_cost` (`db/schema.sql:59`, `deposit_amount` at `:58`); no `replacement_value` column exists anywhere in the schema (checked `db/schema.sql` in full) |
| Availability Status Lifecycle | Described only Available/Rented Out/Under Maintenance/Retired transitions on checkout/return/maintenance/manual actions | Added: "A unit returned Lost, or assessed as a Total Loss, is automatically moved to Retired and is permanently removed from the rentable pool rather than sent for repair." | Lost → Retired at return: `server/src/db/inventory.js:198-230` (`markReturnedUnits`, CASE mapping "Lost -> Retired"), driven from `server/src/services/rentals.service.js:268-274` (`lostInventoryIds`). Total Loss → Retired at assessment time: `server/src/services/damage.service.js:189-197` |

## Rows verified UNCHANGED (spot-checked, still accurate)

- Customer Registration, Profile Updates, Activation Status — unchanged, still match `server/src/services/customers.service.js` behavior (not re-quoted here; no factual drift found).
- Equipment Category Management, Equipment Condition Logging, QR Labels and Scan Lookup — unchanged, no code drift found in `server/src/routes/inventory.js` / `client/src/pages/Inventory.jsx`.
- Multi-Item Rental Checkout, Double-Booking Prevention, Rental Billing, Return Processing, Printable Receipt — unchanged; checkout/return transaction verified directly in `server/src/services/rentals.service.js:103-330` this pass.
- Deposit Recording, Unresolved Deposit Visibility — unchanged.
- Damage Documentation (base clause), Damage-to-Maintenance Linkage — unchanged apart from the added replacement-cost sentence noted above.
- Late Fee Calculation, Penalty Resolution — unchanged; `db/schema.sql:257-277` (`Late_Penalties`, generated `penalty_amount`) matches.
- Maintenance Log Creation, Maintenance Status Tracking — unchanged.
- Operational Dashboard — unchanged.
- Self-Service Password Change, Role-Based Access Control — unchanged.

## Rows removed

None. Every row from the existing Table 13 survives, either verbatim or with the fix/addition noted above.

## Claims I could NOT verify (and did not write into the HTML)

- I did not add a row claiming the replacement-cost prefill is anything more than a *starting suggestion* staff can overwrite — `DamageBody.jsx` only sets the initial form value; `damage.service.js`'s `create()` accepts whatever `charge_to_customer` the request body carries (`nonNegativeMoney(payload.charge_to_customer, ...)`, `server/src/services/damage.service.js:100`). I deliberately worded the Damage Documentation row as "suggests," not "charges automatically."
- I did not claim phone/email validation is described as a user-facing requirement row, because the brief's instruction to keep the table at its existing register (feature-level, not field-level validation rules) makes a dedicated row for input-format validation feel like the wrong grain for this table — every other row in Table 13 describes a capability, not a validation rule. I verified it exists (`server/src/shared/validate.js:119-150`, mirrored client-side in `client/src/pages/Customers.jsx`) in case you want it added as its own row; I left it out by judgment call rather than because it's unverified. Flagging this explicitly — tell me if you want a dedicated "Input Validation" row added.
- I did not find any code that computes the Lost-item charge automatically from `replacement_cost` at return time — the charge is always staff-entered at the damage-assessment step (with the replacement cost only as a prefill). I have not seen anything that would justify a stronger claim like "the system charges the customer the replacement cost."

## Not addressed (out of scope per brief)

- Table 14 (role privilege summary) and the surrounding Section 2.6 prose were not touched — brief scoped this pass to Table 13 only.
