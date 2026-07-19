# 0025: Maintenance stage history is an append-only child table

- Status: Accepted
- Date: 2026-07-19
- Related: ADR-0008 (FK on-delete policy — amended by this record), ADR-0024

## Context

ADR-0024 gave maintenance a six-stage pipeline, which makes a job's *current*
position legible. It does not record how the job got there. `Maintenance_Logs`
carries `started_at` and `completed_at` and nothing else, so "why has this
been Awaiting Parts since Tuesday, and who moved it there" was unanswerable —
and no entity in this system had ever stored a status history, so there was
no pattern to copy.

The tracker is the forcing function. What makes a parcel tracker legible is
not the dots; it is the stamped list underneath ("Departed facility, 4:02 PM,
Manila hub"). Six dots with no history is a progress bar with extra steps.

## Options considered

- **A child table, one row per transition (chosen):** carries actor, time and
  a note per event; the pipeline can grow without touching the schema again.
  Costs a table and an insert inside every transition transaction.
- **One timestamp column per stage on `Maintenance_Logs`:** no new table, but
  six nullable DATETIMEs, no actor, no notes, no record of a correction — and
  another column every time a stage is added. Repeating columns for a
  repeating fact is the 1NF violation 3NF exists to rule out.
- **A general audit table for the whole app:** more useful in the abstract,
  far more design (polymorphic FKs or a JSON blob) for one caller, and the
  generality is unearned until a second caller exists.

## Decision

Add `Maintenance_Events`: `event_id`, `maintenance_id`, `from_stage`
(NULL on the log's creation event), `to_stage`, `note`, `recorded_by`,
`recorded_at`.

- **Append-only by construction, not by trigger.** `db/maintenanceEvents.js`
  exposes an insert and a read; there is no update and no delete. The schema
  deliberately avoids triggers elsewhere, and this stays consistent with that.
- **`recorded_by` comes from `req.session.user`, never the request body** —
  an audit row whose actor the caller can choose audits nothing.
- **Written inside the same transaction as the move it describes**, so the
  history can never disagree with the log's own stage, and a rejected move
  leaves no trace of something that did not happen.
- **`ON DELETE CASCADE` on the log FK**, against this schema's usual
  RESTRICT/SET NULL policy — see below.
- **No `cancelled_at` column.** Cancellation time is the `recorded_at` of the
  event whose `to_stage` is `Cancelled`. A third timestamp beside
  `started_at`/`completed_at` would reintroduce exactly the redundancy this
  table removes.

**This makes the graded domain set 11 tables, not 10.** The claim is updated
in the schema header, the PRD (FR10 and the acceptance checklist), the data
dictionary, and ADR-0003.

### CASCADE as a documented exception to ADR-0008

ADR-0008 enumerates RESTRICT (protect financial records) and SET NULL
(nullable provenance). An event is neither: it is a child audit row with no
meaning apart from its parent, and it is not a financial record. Two concrete
reasons it must cascade rather than restrict:

1. Deleting a log with RESTRICT would be impossible, not merely guarded — the
   parent could never be removed while any history existed.
2. Every maintenance test fixture deletes its logs in teardown. Under RESTRICT
   the entire suite's teardown breaks the moment events exist.

ADR-0008 gains CASCADE as a third, narrowly-scoped category: **non-financial
child audit rows whose parent's deletion makes them meaningless.**

## Consequences

The detail modal shows a real timeline — stage, time, who, and why — and the
"Awaiting Parts" case finally explains itself. The seed carries hand-written
events for all seven logs, and a test pins the invariant that every log's
latest event names its current stage, so a seed that contradicted its own
history would fail rather than render a timeline that argues with the badge
beside it.

**Given up:** an eleventh table to explain at defense; the seven-value stage
enum is now declared in four column definitions that must stay byte-identical;
`create()` and every transition carry an extra insert; `POST /maintenance` and
`PATCH /:id/status` grew a `sessionUser` parameter, rippling through the
controller. Append-only is a convention this module keeps, not something the
database enforces — a stray `UPDATE Maintenance_Events` in a future migration
would not be stopped.

## Generalizes to

**When a record's history matters, store the transitions; do not widen the
record.** Adding `stage_2_at`, `stage_3_at` columns is the readable-today,
unmaintainable-tomorrow shape: it cannot carry an actor or a reason, it grows
with the state machine, and it silently loses corrections. One child row per
event costs a join and buys every question anyone will later ask.

**The FK on-delete rule follows what the child MEANS, not a house default.**
Financial records restrict; provenance nulls; audit trails whose parent is
gone cascade. A blanket policy applied without that distinction produces
parents that can never be deleted and test suites that cannot tear down.
